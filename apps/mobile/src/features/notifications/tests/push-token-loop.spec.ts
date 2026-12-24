const TOKEN = 'synthetic-fcm-token-0123456789';
let mockDeviceToken = TOKEN;
let mockListener: ((token: { data: string }) => void) | undefined;
let mockEmitFirst = false;
const mockRegister = jest.fn(async (_device: { token: string; language?: string }, _access: string) => ({ enabled: true }));
const mockMe = jest.fn(async () => ({ pushEnabled: true }));
const mockRead: jest.Mock<Promise<{ data: string }>, []> = jest.fn(async () => {
  // Android emits the "new token" event on every read, even when the token is unchanged.
  const token = mockDeviceToken;
  if (mockRead.mock.calls.length > 20) return { data: token }; // Lets a loop fail the test instead of running forever.
  if (mockEmitFirst) mockListener?.({ data: token }); else setTimeout(() => mockListener?.({ data: token }), 0);
  return { data: token };
});

jest.mock('react-native', () => ({ Platform: { OS: 'android' } }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'install-0123456789abcdef' }));
jest.mock('expo-secure-store', () => ({ getItemAsync: async () => 'install-0123456789abcdef', setItemAsync: async () => undefined }));
jest.mock('expo-notifications', () => ({
  AndroidImportance: { DEFAULT: 3 }, AndroidNotificationVisibility: { PRIVATE: 0 },
  setNotificationChannelAsync: async () => undefined,
  getPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  getDevicePushTokenAsync: () => mockRead(),
  addPushTokenListener: (listener: typeof mockListener) => { mockListener = listener; return { remove: () => { mockListener = undefined; } }; },
}));
jest.mock('../../../app/auth-runtime', () => ({
  authManager: { authorized: (run: (access: string) => unknown) => run('synthetic-access') },
  authApi: {
    me: () => mockMe(), registerPush: (device: { token: string }, access: string) => mockRegister(device, access),
    updateProfile: async () => ({ pushEnabled: true }), removePush: async () => undefined,
  },
}));

const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

describe('push token events', () => {
  let push: typeof import('../services/push');
  let subscription: { remove(): void };
  beforeEach(() => {
    jest.resetModules(); jest.clearAllMocks();
    mockDeviceToken = TOKEN; mockEmitFirst = false;
    push = require('../services/push');
    subscription = push.watchPushToken(() => 'vi');
  });
  afterEach(() => subscription.remove());

  it('registers once when reading the token echoes the same token back', async () => {
    await push.refreshPushRegistration('vi'); await settle();
    expect(mockRegister).toHaveBeenCalledTimes(1);
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it('stops even if the event arrives before the token is returned', async () => {
    mockEmitFirst = true;
    await push.refreshPushRegistration('vi'); await settle();
    expect(mockRegister.mock.calls.length).toBeLessThanOrEqual(2);
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it('does not start a loop when notifications are turned on in Profile', async () => {
    await push.pushController.enable('vi'); await settle();
    expect(mockRegister).toHaveBeenCalledTimes(1);
  });

  it('registers a really rotated token once, without reading it again', async () => {
    await push.refreshPushRegistration('vi'); await settle();
    mockListener?.({ data: 'rotated-fcm-token-0123456789' }); mockListener?.({ data: 'rotated-fcm-token-0123456789' }); await settle();
    expect(mockRegister).toHaveBeenCalledTimes(2);
    expect(mockRegister).toHaveBeenLastCalledWith(expect.objectContaining({ token: 'rotated-fcm-token-0123456789', language: 'vi' }), 'synthetic-access');
    expect(mockRead).toHaveBeenCalledTimes(1);
  });

  it('still registers again on a later app start or language change', async () => {
    await push.refreshPushRegistration('vi'); await settle();
    await push.refreshPushRegistration('en'); await settle();
    expect(mockRegister).toHaveBeenCalledTimes(2);
    expect(mockRegister).toHaveBeenLastCalledWith(expect.objectContaining({ language: 'en' }), 'synthetic-access');
  });
});
