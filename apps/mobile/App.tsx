import { StatusBar } from 'react-native';
import { AuthRoot } from './src/features/auth/screens/AuthScreen';
import { AppProviders } from './src/app/AppProviders';
import { UpdatePrompt } from './src/features/updates/UpdatePrompt';
import { useTheme } from 'react-native-paper';
function ThemedStatusBar() { const theme = useTheme(); return <StatusBar barStyle={theme.dark ? 'light-content' : 'dark-content'}/>; }

export default function App() {
  return <AppProviders><ThemedStatusBar/><AuthRoot/><UpdatePrompt/></AppProviders>;
}
