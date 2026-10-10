import {
  createContext,
  useContext,
  useEffect,
  useState,
  useRef,
  type PropsWithChildren,
} from 'react';
import { Platform } from 'react-native';
import { MD3DarkTheme, MD3LightTheme, PaperProvider } from 'react-native-paper';
import { AppIcon } from '../components/AppIcon';
import { defaultPreferences, normalizePreferences, type Preferences } from './preference-values';
import * as SQLite from 'expo-sqlite';
import { darkPalette, lightPalette } from './palette';
const defaults = defaultPreferences;
const Context = createContext({
  ...defaults,
  setMode: (_: Preferences['mode']) => {},
  setLanguage: (_: Preferences['language']) => {},
  t: (...copy: readonly string[]) => copy[0],
});
export function PreferencesProvider({ children }: PropsWithChildren) {
  const [prefs, setPrefs] = useState(defaults),
    [ready, setReady] = useState(false);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    if (Platform.OS === 'web') {
      setReady(true);
      return;
    }
    void (async () => {
      const db = await SQLite.openDatabaseAsync('lens-preferences.db');
      await db.execAsync(
        'CREATE TABLE IF NOT EXISTS preferences (id INTEGER PRIMARY KEY, value TEXT NOT NULL)',
      );
      const row = await db.getFirstAsync<{ value: string }>(
        'SELECT value FROM preferences WHERE id=1',
      );
      if (row) {
        setPrefs(normalizePreferences(JSON.parse(row.value)));
      }
    })()
      .catch(() => {})
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (!ready || Platform.OS === 'web') return;
    writes.current = writes.current
      .catch(() => {})
      .then(() =>
        SQLite.openDatabaseAsync('lens-preferences.db')
          .then((db) =>
            db.runAsync(
              'INSERT OR REPLACE INTO preferences (id,value) VALUES (1,?)',
              JSON.stringify(prefs),
            ),
          )
          .catch(() => {}),
      );
  }, [prefs, ready]);
  const dark = prefs.mode === 'dark';
  const base = dark ? MD3DarkTheme : MD3LightTheme;
  const theme = {
    ...base,
    roundness: 5,
    colors: {
      ...base.colors,
      ...(dark ? darkPalette : lightPalette),
    },
  };
  return (
    <Context.Provider
      value={{
        ...prefs,
        setMode: (mode) => setPrefs((p) => ({ ...p, mode })),
        setLanguage: (language) => setPrefs((p) => ({ ...p, language })),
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
