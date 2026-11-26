import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const babel = require('@babel/core');
const generate = require('@babel/generator').default;
const collectDependencies = require('metro/private/ModuleGraph/worker/collectDependencies').default;
const project = new URL('../../../', import.meta.url);
const asyncModule = 'metro-runtime/src/modules/asyncRequire';

// Execute the real service after Metro's dependency transform. The native SDK is
// present in the installed bundle, while optional development chunk transport is
// unavailable. These tests exercise service behavior, not source-string shapes.
async function bundledService(path, bindings) {
  const source = await readFile(new URL(path, project), 'utf8');
  const { ast } = babel.transformSync(source, {
    filename: path, ast: true, code: false, babelrc: false, configFile: false,
    presets: [require.resolve('@babel/preset-typescript')],
    plugins: [require.resolve('@babel/plugin-transform-modules-commonjs')],
  });
  const { dependencies } = collectDependencies(ast, {
    asyncRequireModulePath: asyncModule, dependencyMapName: '__dependencies',
    dynamicRequires: 'reject', inlineableCalls: [], keepRequireNames: false,
    allowOptionalDependencies: false, unstable_allowRequireContext: false,
  });
  const state = { chunkRequests: 0, nativeLoads: 0 };
  const exports = {};
  const context = vm.createContext({
    exports, module: { exports }, process: { env: { EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID: 'qa.apps.googleusercontent.com' } },
    __dependencies: dependencies.map(item => item.name),
    require: name => {
      if (name === asyncModule) return async () => {
        state.chunkRequests++;
        throw new Error('Development chunk transport unavailable');
      };
      if (!(name in bindings)) throw new Error('Unexpected service dependency: ' + name);
      if (name === 'react-native-nitro-google-signin') state.nativeLoads++;
      return bindings[name];
    },
  });
  vm.runInContext(generate(ast).code, context, { timeout: 3000 });
  return { api: exports, state };
}

class AuthFailure extends Error {
  constructor(status, code) { super(code); this.status = status; this.code = code; }
}

test('bundled Google login reaches the picker without development chunk transport', async () => {
  const calls = [];
  const sdk = {
    configure: value => calls.push(['configure', value]),
    checkPlayServices: async () => true,
    presentExplicitSignIn: async () => { calls.push(['picker']); return { type: 'success', data: { idToken: 'synthetic-id-token' } }; },
    signOut: async () => calls.push(['signOut']),
  };
  const { api, state } = await bundledService('apps/mobile/src/features/auth/services/google-sign-in.ts', {
    'react-native': { Platform: { OS: 'android' } },
    './session-manager': { AuthFailure },
    'react-native-nitro-google-signin': { GoogleOneTapSignIn: sdk },
  });
  assert.equal(state.nativeLoads, 0, 'SDK must stay deferred until user action');
  const exchanges = [];
  await api.signInWithGoogle({ completeOAuth: action => action() }, {
    startNativeGoogle: async () => ({ nonce: 'synthetic-nonce', challengeId: 'synthetic-challenge' }),
    completeNativeGoogle: async (...args) => { exchanges.push(args); return {}; },
  });
  assert.equal(calls.filter(([name]) => name === 'picker').length, 1);
  assert.equal(exchanges.length, 1);
  assert.deepEqual(exchanges[0], ['synthetic-challenge', 'synthetic-id-token']);
  assert.equal(state.chunkRequests, 0);
});

test('bundled calendar authorization resolves the installed native module without chunk transport', async () => {
  const calls = [];
  const { api, state } = await bundledService('apps/mobile/src/features/calendar/services/calendar-api.ts', {
    'react-native': { Platform: { OS: 'android' } },
    '../../auth/services/session-manager': { AuthFailure },
    '../../../shared/api/http-client': { createHttpClient: () => () => { throw new Error('No HTTP expected'); } },
    '../../../shared/preferences/timezone': {},
    'expo-modules-core': { requireOptionalNativeModule: name => {
      assert.equal(name, 'LensCalendar');
      return { authorize: async id => { calls.push(id); return { serverAuthCode: 'synthetic-calendar-code' }; } };
    } },
  });
  const grant = await api.authorizeCalendar('synthetic-web-client');
  assert.equal(grant.serverAuthCode, 'synthetic-calendar-code');
  assert.deepEqual(calls, ['synthetic-web-client']);
  assert.equal(state.chunkRequests, 0);
});

function authBindings(platform, sdk) {
  return { 'react-native': { Platform: platform }, './session-manager': { AuthFailure },
    'react-native-nitro-google-signin': { GoogleOneTapSignIn: sdk } };
}
function authFlow() {
  const exchanges = [];
  return { exchanges, manager: { completeOAuth: action => action() }, api: {
    startNativeGoogle: async () => ({ nonce: 'qa-nonce', challengeId: 'qa-challenge' }),
    completeNativeGoogle: async (...args) => { exchanges.push(args); return {}; },
  } };
}

test('cancelled bundled Google login never exchanges and allows a new explicit attempt', async () => {
  let attempts = 0;
  const sdk = { configure() {}, checkPlayServices: async () => true, signOut: async () => {},
    presentExplicitSignIn: async () => ++attempts === 1 ? { type: 'cancelled' } : { type: 'success', data: { idToken: 'synthetic-retry' } } };
  const { api, state } = await bundledService('apps/mobile/src/features/auth/services/google-sign-in.ts', authBindings({ OS: 'android' }, sdk));
  const flow = authFlow();
  await assert.rejects(api.signInWithGoogle(flow.manager, flow.api), { code: 'OAUTH_CANCELLED' });
  assert.equal(flow.exchanges.length, 0);
  await api.signInWithGoogle(flow.manager, flow.api);
  assert.equal(flow.exchanges.length, 1);
  assert.equal(state.chunkRequests, 0);
});

test('non-Android Google entry rejects before touching the native SDK', async () => {
  const bindings = authBindings({ OS: 'web' }, {});
  Object.defineProperty(bindings, 'react-native-nitro-google-signin', { get() { throw new Error('SDK must not initialize'); } });
  const { api, state } = await bundledService('apps/mobile/src/features/auth/services/google-sign-in.ts', bindings);
  const flow = authFlow();
  await assert.rejects(api.signInWithGoogle(flow.manager, flow.api), { code: 'GOOGLE_ANDROID_ONLY' });
  assert.equal(state.nativeLoads, 0);
  assert.equal(flow.exchanges.length, 0);
});

test('native initialization failure stays recoverable without a false token exchange', async () => {
  let available = false;
  const sdk = { configure() {}, checkPlayServices: async () => true, signOut: async () => {},
    presentExplicitSignIn: async () => ({ type: 'success', data: { idToken: 'synthetic-recovered' } }) };
  const bindings = authBindings({ OS: 'android' }, sdk);
  Object.defineProperty(bindings, 'react-native-nitro-google-signin', { get() {
    if (!available) throw new Error('Native registration unavailable');
    return { GoogleOneTapSignIn: sdk };
  } });
  const { api } = await bundledService('apps/mobile/src/features/auth/services/google-sign-in.ts', bindings);
  const flow = authFlow();
  await assert.rejects(api.signInWithGoogle(flow.manager, flow.api), { code: 'GOOGLE_NATIVE_UNAVAILABLE' });
  assert.equal(flow.exchanges.length, 0);
  available = true;
  await api.signInWithGoogle(flow.manager, flow.api);
  assert.equal(flow.exchanges.length, 1);
});

test('missing calendar native object or authorization method requests a rebuild safely', async () => {
  for (const native of [null, {}, { authorizeAccount: async () => ({}) }]) {
    const { api } = await bundledService('apps/mobile/src/features/calendar/services/calendar-api.ts', {
      'react-native': { Platform: { OS: 'android' } },
      '../../auth/services/session-manager': { AuthFailure },
      '../../../shared/api/http-client': { createHttpClient: () => () => {} },
      '../../../shared/preferences/timezone': {},
      'expo-modules-core': { requireOptionalNativeModule: () => native },
    });
    await assert.rejects(api.authorizeCalendar('synthetic-client'), { code: 'CALENDAR_NATIVE_REBUILD_REQUIRED' });
  }
});
