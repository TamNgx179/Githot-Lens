import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActivityIndicator, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useAuth } from '../../auth/context/AuthProvider';
import { AuthFailure } from '../../auth/services/session-manager';
import { zaloApi } from '../services/zalo-runtime';
import { zaloLinkInbox } from '../services/zalo-link-inbox';

/** Opened by the link the bot sends. The accounts are connected only after the user confirms here. */
export function ZaloLinkPrompt() {
  const { manager, user } = useAuth(), ticket = useSyncExternalStore(zaloLinkInbox.subscribe, zaloLinkInbox.current);
  return user && ticket ? <Prompt key={`${user.id}:${manager.sessionEpoch}:${ticket}`} ticket={ticket} /> : null;
}
type Problem = 'expired' | 'linked' | 'taken' | 'off' | 'limit' | 'error';
const problems: Record<string, Problem> = { ZALO_LINK_EXPIRED: 'expired', ZALO_ALREADY_LINKED: 'linked', ZALO_ACCOUNT_TAKEN: 'taken', ZALO_DISABLED: 'off', ZALO_RATE_LIMITED: 'limit' };
function Prompt({ ticket }: { ticket: string }) {
  const { manager, user } = useAuth(), { t } = usePreferences(), feedback = useFeedback(), { colors } = useTheme(), alive = useRef(true);
  const [name, setName] = useState<string | null | undefined>(undefined), [busy, setBusy] = useState(false), [problem, setProblem] = useState<Problem | null>(null);
  const fail = (error: unknown) => { if (alive.current) setProblem(error instanceof AuthFailure && problems[error.code] || 'error'); };
  const look = () => { setProblem(null); void manager.authorized(token => zaloApi.previewLink(token, ticket)).then(value => { if (alive.current) setName(value); }).catch(fail); };
  useEffect(() => { alive.current = true; look(); return () => { alive.current = false; }; }, []);
  const connect = async () => {
    setBusy(true); setProblem(null);
    try {
      await manager.authorized(token => zaloApi.link(token, ticket));
      zaloLinkInbox.notifyLinked(); feedback.show(t('Zalo connected', 'Đã kết nối Zalo'), 'success'); zaloLinkInbox.clear();
    } catch (error) { fail(error); if (alive.current) setBusy(false); }
  };
  const ready = name !== undefined, retry = problem === 'error', button = { minHeight: 48 };
  const text = problem && {
    expired: t('This link has expired or was already used. Send the bot any message to get a new one.', 'Link này đã hết hạn hoặc đã dùng. Hãy nhắn cho bot một câu bất kỳ để nhận link mới.'),
    linked: t('Your Lens account is already connected to a Zalo account. Disconnect it in Profile first.', 'Tài khoản Lens của bạn đã kết nối với một Zalo. Hãy ngắt kết nối trong Hồ sơ trước.'),
    taken: t('This Zalo account is already connected to another Lens account.', 'Zalo này đã kết nối với một tài khoản Lens khác.'),
    off: t('Zalo is not available right now. Try again later.', 'Zalo đang tạm dừng. Hãy thử lại sau.'),
    limit: t('Too many attempts. Try again in an hour.', 'Bạn thử quá nhiều lần. Hãy thử lại sau một giờ.'),
    error: t('That did not work. Check your connection and try again.', 'Chưa thực hiện được. Kiểm tra kết nối rồi thử lại.'),
  }[problem];
  return <KeyboardSafeDialog visible busy={busy} onClose={zaloLinkInbox.clear} actionsLayout="row" actions={<>
    <Button disabled={busy} contentStyle={button} onPress={zaloLinkInbox.clear}>{t('Close', 'Đóng')}</Button>
    {retry && !ready && <Button mode="contained" contentStyle={button} onPress={look}>{t('Retry', 'Thử lại')}</Button>}
    {ready && (!problem || retry) && <Button mode="contained" disabled={busy} loading={busy} contentStyle={button} onPress={() => void connect()}>{t('Connect', 'Kết nối')}</Button>}
  </>}>
    <Text variant="titleLarge" accessibilityRole="header">{t('Connect this Zalo?', 'Kết nối Zalo này?')}</Text>
    {!problem && !ready && <ActivityIndicator accessibilityLabel={t('Checking the link', 'Đang kiểm tra link')} />}
    {ready && (!problem || retry) && <>
      <Text>Zalo: <Text style={{ fontWeight: '700' }}>{name || t('no name', 'không có tên')}</Text>{'\n'}Lens: <Text style={{ fontWeight: '700' }}>{user!.email}</Text></Text>
      <Text>{t('Continue only if this is your own Zalo.', 'Chỉ tiếp tục nếu đây là Zalo của chính bạn.')}</Text>
      <Text variant="bodySmall" style={{ color: colors.onSurfaceVariant }}>{t('Messages you send to the bot are processed by Zalo, the Lens server and the AI provider. The bot shows each schedule first. When you reply OK it is saved to your connected Google Calendar, or to the device calendar the next time you open Lens. Everyone in a group sees the bot\'s replies there.', 'Tin bạn gửi cho bot được Zalo, máy chủ Lens và nhà cung cấp AI xử lý. Bot luôn gửi lại lịch để bạn xem trước. Khi bạn trả lời OK, lịch được lưu vào Google Calendar đã kết nối, hoặc vào lịch máy khi bạn mở Lens. Mọi người trong nhóm đều thấy câu trả lời của bot ở đó.')}</Text>
    </>}
    {text && <Text accessibilityRole="alert" style={{ color: colors.error }}>{text}</Text>}
  </KeyboardSafeDialog>;
}
