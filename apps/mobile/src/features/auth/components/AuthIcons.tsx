import { useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
export function FieldIcon({ email }: { email: boolean }) {
  const theme = useTheme();
  return <AppIcon name={email ? 'email-outline' : 'lock-outline'} size={20} color={theme.colors.onSurfaceVariant} />;
}
/** Decorative icons: accessible action names belong to the enclosing button. */
export function EyeIcon({ hidden }: { hidden: boolean }) {
  const theme = useTheme();
  return <AppIcon name={hidden ? 'eye-off-outline' : 'eye-outline'} size={22} color={theme.colors.onSurfaceVariant} />;
}
