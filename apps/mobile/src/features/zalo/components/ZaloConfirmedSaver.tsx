import { useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useAuth } from '../../auth/context/AuthProvider';
import { usePushTarget } from '../../notifications/PushTargetProvider';
import { useConfirmedZaloDrafts } from '../hooks/useZalo';

/** No screen of its own: saves what the person confirmed in Zalo and says so. */
export function ZaloConfirmedSaver() {
  const { manager, user } = useAuth();
  return user ? <Saver key={`${user.id}:${manager.sessionEpoch}`} owner={user.id} /> : null;
}
function Saver({ owner }: { owner: string }) {
  const { arrivals } = usePushTarget(), feedback = useFeedback(), { t } = usePreferences();
  useConfirmedZaloDrafts(owner, arrivals, items => feedback.show(items.length > 1
    ? t(`Saved ${items.length} events from Zalo to the device calendar`, `Đã lưu ${items.length} lịch từ Zalo vào lịch máy`)
    : t(`Saved "${items[0].draft.title}" to the device calendar`, `Đã lưu "${items[0].draft.title}" vào lịch máy`), 'success'));
  return null;
}
