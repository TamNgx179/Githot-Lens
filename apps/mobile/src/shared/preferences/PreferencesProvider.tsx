import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type PropsWithChildren,
} from 'react';
import { AppState, Platform } from 'react-native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider } from 'react-native-paper';
import { AppIcon } from '../components/AppIcon';
import { defaultPreferences, normalizePreferences, type Preferences } from './preference-values';
import { useFonts } from 'expo-font';
import * as SQLite from 'expo-sqlite';
import { darkPalette, lightPalette } from './palette';
import { canonicalTimezone, setAppTimezonePreference, systemTimezone } from './timezone';
const fontAssets = {
  'BeVietnamPro-Regular': require('../../../assets/fonts/BeVietnamPro-Regular.ttf'),
  'BeVietnamPro-SemiBold': require('../../../assets/fonts/BeVietnamPro-SemiBold.ttf'),
  'BeVietnamPro-Bold': require('../../../assets/fonts/BeVietnamPro-Bold.ttf'),
};
const appFonts = Object.fromEntries(Object.entries(MD3LightTheme.fonts).map(([variant, style]) => {
  const weight = /^(display|headline|title)/.test(variant) ? 'Bold'
    : variant.startsWith('label') || Number(style.fontWeight) >= 500 ? 'SemiBold' : 'Regular';
  return [variant, {
    ...style,
    fontFamily: `BeVietnamPro-${weight}`,
    fontWeight: 'normal',
    letterSpacing: Platform.OS === 'android' ? 0 : style.letterSpacing,
    ...('fontSize' in style && { lineHeight: Math.max(style.lineHeight, Math.ceil(style.fontSize * 1.3)) }),
  }];
})) as typeof MD3LightTheme.fonts;

const defaults = defaultPreferences;
const Context = createContext({
  ...defaults,
  setMode: (_: Preferences['mode']) => {},
  setLanguage: (_: Preferences['language']) => {},
  effectiveTimezone: systemTimezone(),
  timezoneReady: false,
  preferenceError: false,
  setTimezone: async (_: string): Promise<void> => { throw new Error('PREFERENCES_UNAVAILABLE'); },
  markIntroSeen: () => {},
  t: (...copy: readonly string[]) => copy[0],
});
export function PreferencesProvider({ children }: PropsWithChildren) {
  const [fontsLoaded] = useFonts(fontAssets);
  const [prefs, setPrefs] = useState(defaults),
    [ready, setReady] = useState(false);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  const database = useRef<Promise<SQLite.SQLiteDatabase> | null>(null);
  const getDatabase = () => {
    if (!database.current) {
      // Own and retain one connection. Reopening an unowned native cached handle can
      // fail after its previous JS wrapper was released, especially on Fast Refresh.
      const opening = SQLite.openDatabaseAsync('lens-preferences.db', { useNewConnection: true }).then(async db => {
        try {
          await db.execAsync('CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY, value TEXT NOT NULL)');
          return db;
        } catch (error) { await db.closeAsync().catch(() => {}); throw error; }
      });
      database.current = opening;
      void opening.catch(() => { if (database.current === opening) database.current = null; });
    }
    return database.current;
  };
  const latest = useRef(prefs), alive = useRef(true);
  const [deviceZone, setDeviceZone] = useState(systemTimezone), [preferenceError, setPreferenceError] = useState(false);
  useEffect(() => {
    alive.current = true;
    const refresh = () => setDeviceZone(systemTimezone());
    const sub = AppState.addEventListener('change', state => { if (state === 'active') refresh(); });
    const timer = setInterval(refresh, 5000);
    return () => { alive.current = false; sub.remove(); clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (Platform.OS === 'web') {
      setReady(true);
      return;
    }
    let mounted = true;
    const initialization = (async () => {
      const db = await getDatabase();
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM preferences WHERE id=1',
      );
      if (row && mounted) {
        const raw = JSON.parse(row.value), next = normalizePreferences(raw);
        if (raw.timezone && raw.timezone !== 'system' && !canonicalTimezone(raw.timezone)) setPreferenceError(true);
        latest.current = next; setAppTimezonePreference(next.timezone); setPrefs(next);
      }
    })()
      .catch(() => { if (mounted) setPreferenceError(true); })
      .finally(() => { if (mounted) setReady(true); });
    return () => {
      mounted = false;
      const owned = database.current;
      database.current = null;
      // Let hydration and already accepted writes settle before releasing this handle.
      void Promise.allSettled([initialization, writes.current]).then(async () => {
        if (owned) await (await owned).closeAsync();
      }).catch(() => {});
    };
  }, []);
  const update = (patch: Partial<Preferences>) => {
    if (!ready) return Promise.reject(new Error('PREFERENCES_LOADING'));
    const connection = Platform.OS !== 'web' ? getDatabase() : null;
    const operation = writes.current.catch(() => {}).then(async () => {
      const next = { ...latest.current, ...patch };
      if (connection) {
        const db = await connection;
        await db.runAsync('INSERT OR REPLACE INTO preferences (id,value) VALUES (1,?)', JSON.stringify(next));
      }
      latest.current = next; setAppTimezonePreference(next.timezone);
      if (alive.current) { setPrefs(next); setPreferenceError(false); }
    });
    writes.current = operation;
    return operation.catch(error => { if (alive.current) setPreferenceError(true); throw error; });
  };
  const dark = prefs.mode === 'dark';
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const theme = {
    ...base,
    roundness: 5,
    fonts: fontsLoaded ? appFonts : base.fonts,
    colors: {
      ...base.colors,
      ...(dark ? darkPalette : lightPalette),
    },
  };
  return (
    <Context.Provider
      value={{
        ...prefs,
        setMode: mode => { void update({ mode }).catch(() => {}); },
        setLanguage: language => { void update({ language }).catch(() => {}); },
        markIntroSeen: () => { void update({ introSeen: true }).catch(() => {}); },
        effectiveTimezone: prefs.timezone === 'system' ? deviceZone : canonicalTimezone(prefs.timezone),
        timezoneReady: ready, preferenceError,
        setTimezone: async timezone => {
          const normalized = timezone === 'system' ? 'system' : canonicalTimezone(timezone);
          if (!normalized) throw new Error('CALENDAR_TIMEZONE_INVALID');
          await update({ timezone: normalized });
        },
        t: (...copy) => copy[prefs.language === 'vi' ? 1 : 0] || copy[0],
      }}
    >
      <PaperProvider
        theme={theme}
        settings={{
          icon: (props) => (
            <AppIcon name={props.name} size={props.size} color={props.color} />
          ),
        }}
      >
        {children}
      </PaperProvider>
    </Context.Provider>
  );
}
export const usePreferences = () => useContext(Context);
