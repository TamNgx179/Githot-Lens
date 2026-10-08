import { StatusBar } from 'react-native';
import { AuthRoot } from './src/features/auth/screens/AuthScreen';
import { AppProviders } from './src/app/AppProviders';

export default function App() {
  return <AppProviders><StatusBar barStyle="dark-content"/><AuthRoot/></AppProviders>;
}
