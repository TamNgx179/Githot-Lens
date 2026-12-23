import { useRoute, type RouteProp } from '@react-navigation/native';
import type { MainTabParams } from './navigation/navigation.types';
import { useAuth } from '../features/auth/context/AuthProvider';
import { CalendarScreen } from '../features/calendar/screens/CalendarScreen';
import { ZaloDrafts } from '../features/zalo/components/ZaloDrafts';
import { zaloLedger } from '../features/zalo/services/zalo-runtime';
import { useLocalFeatures } from './FeatureRuntimeProvider';

export function ConnectedCalendarScreen() {
  const root = useLocalFeatures(), { user } = useAuth();
  const route = useRoute<RouteProp<MainTabParams, 'Calendar'>>();
  return <CalendarScreen focusDate={route.params?.focusDate} focusVisit={route.params?.visit}
    externalReview={root.calendarReview} onReviewConsumed={() => root.setCalendarReview(null)}
    accessory={editing => <ZaloDrafts current={root.calendarReview} editing={editing} onReview={root.setCalendarReview} />}
    onReviewSave={user ? (requestId, state) => zaloLedger(user.id).report(requestId, state) : undefined} />;
}
