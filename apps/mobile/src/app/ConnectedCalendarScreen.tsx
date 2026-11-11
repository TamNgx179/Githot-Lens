import { useRoute, type RouteProp } from '@react-navigation/native';
import type { MainTabParams } from './navigation/navigation.types';
import { CalendarScreen } from '../features/calendar/screens/CalendarScreen';
import { useLocalFeatures } from './FeatureRuntimeProvider';

export function ConnectedCalendarScreen() {
  const root = useLocalFeatures();
  const route = useRoute<RouteProp<MainTabParams, 'Calendar'>>();
  return <CalendarScreen focusDate={route.params?.focusDate} focusVisit={route.params?.visit}
    externalReview={root.calendarReview} onReviewConsumed={() => root.setCalendarReview(null)} />;
}
