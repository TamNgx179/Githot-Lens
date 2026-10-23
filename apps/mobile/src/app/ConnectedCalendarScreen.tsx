import { CalendarScreen } from '../features/calendar/screens/CalendarScreen';
import { useLocalFeatures } from './FeatureRuntimeProvider';

export function ConnectedCalendarScreen() {
  const root = useLocalFeatures();
  return <CalendarScreen externalReview={root.calendarReview} onReviewConsumed={() => root.setCalendarReview(null)} />;
}
