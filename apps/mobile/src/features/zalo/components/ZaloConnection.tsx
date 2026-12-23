import { useEffect, useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useAuth } from '../../auth/context/AuthProvider';
import { useZaloConnection } from '../hooks/useZalo';
import { codeCopier } from '../services/zalo-runtime';

export function ZaloConnection() {
  const { manager, user } = useAuth();
  return user ? <Connection key={`${user.id}:${manager.sessionEpoch}`} /> : null;
}
function Remaining({ deadline, onExpired }: { deadline: number; onExpired(): void }) {
  const { t } = usePreferences(), [now, setNow] = useState(Date.now);
  const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!seconds) onExpired(); }, [seconds]);
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return <Text variant="bodySmall">{t(`Expires in ${clock}`, `Hết hạn sau ${clock}`)}</Text>;
}
function Connection() {
  const zalo = useZaloConnection(), { t } = usePreferences(), theme = useTheme(), { colors } = theme;
  const [open, setOpen] = useState(false), [confirming, setConfirming] = useState(false), [expired, setExpired] = useState<string | null>(null);
  const [copied, setCopied] = useState(false), [openFailed, setOpenFailed] = useState(false);
  const { status, code } = zalo;
  if (!status?.available) return null;
  const link = status.link, name = link?.displayName, waiting = status.pendingDrafts;
  const state = link ? name ? t(`Connected as ${name}`, `Đã kết nối: ${name}`) : t('Connected', 'Đã kết nối') : t('Not connected', 'Chưa kết nối');
  const close = () => { if (zalo.busy) return; setOpen(false); setConfirming(false); zalo.clearCode(); };
  const issue = () => { setCopied(false); setOpenFailed(false); setExpired(null); void zalo.requestCode(); };
  const codeExpired = Boolean(code && expired === code.code), copy = codeCopier(), botUrl = code?.botUrl ?? status.botUrl;
  const button = { minHeight: 48 };
  const actions = link ? confirming ? <>
    <Button disabled={zalo.busy} contentStyle={button} onPress={() => setConfirming(false)}>{t('Cancel', 'Hủy')}</Button>
    <Button mode="contained" buttonColor={colors.error} textColor={colors.onError} disabled={zalo.busy} loading={zalo.busy} contentStyle={button}
      onPress={() => void zalo.disconnect().then(done => { if (done) { setConfirming(false); setOpen(false); } })}>{t('Disconnect', 'Ngắt kết nối')}</Button>
  </> : <>
    <Button textColor={colors.error} contentStyle={button} onPress={() => setConfirming(true)}>{t('Disconnect Zalo', 'Ngắt kết nối Zalo')}</Button>
    <Button mode="contained" contentStyle={button} onPress={close}>{t('Done', 'Xong')}</Button>
  </> : <>
    <Button disabled={zalo.busy} contentStyle={button} onPress={close}>{t('Close', 'Đóng')}</Button>
    {(!code || codeExpired) && <Button mode="contained" disabled={zalo.busy} loading={zalo.busy} contentStyle={button} onPress={issue}>
      {code ? t('Get a new code', 'Lấy mã mới') : t('Agree and get code', 'Đồng ý và lấy mã')}</Button>}
    {code && !codeExpired && botUrl && <Button mode="contained" contentStyle={button} onPress={() => { setOpenFailed(false); void Linking.openURL(botUrl).catch(() => setOpenFailed(true)); }}>{t('Open Zalo', 'Mở Zalo')}</Button>}
  </>;
  return <>
    <Text variant="titleSmall" style={{ paddingHorizontal: 4, marginTop: 4, letterSpacing: .7, fontSize: 12 }}>{t('CONNECTIONS', 'KẾT NỐI')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Zalo, ${state}`} onPress={() => { setExpired(null); setOpen(true); }}
      style={({ pressed }) => ({ ...surfaceDepth(theme.dark, 'card'), minHeight: 56, borderRadius: 26, paddingHorizontal: 14, paddingVertical: 10, gap: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, opacity: pressed ? .65 : 1 })}>
      <AppIcon name="chat-outline" size={20} color={colors.primary} />
      <View style={{ flex: 1, gap: 2 }}><Text>Zalo</Text><Text variant="bodySmall" numberOfLines={1} style={{ color: colors.onSurfaceVariant }}>{state}</Text></View>
      <AppIcon name="chevron-right" size={18} color={colors.primary} />
    </Pressable>
    <KeyboardSafeDialog visible={open} busy={zalo.busy} onClose={close} actions={actions} actionsLayout="row">
      <Text variant="titleLarge" accessibilityRole="header">{confirming && link ? t('Disconnect Zalo?', 'Ngắt kết nối Zalo?') : link ? 'Zalo' : t('Connect Zalo', 'Kết nối Zalo')}</Text>
      {link ? <><Text accessibilityLiveRegion="polite">{confirming
        ? t('Waiting drafts will be deleted. Events already in your calendar stay.', 'Các bản nháp đang chờ sẽ bị xóa. Sự kiện đã lưu vào lịch vẫn còn.')
        : `${state}. ${t('Send the bot a schedule, then review it in Calendar.', 'Gửi lịch cho bot rồi kiểm tra trong mục Lịch.')}`}</Text>
        {!confirming && <Text>{t('In a group, type @ and pick the bot, then write the event. The draft goes only to your Lens.', 'Trong nhóm, gõ @ rồi chọn bot và viết nội dung lịch. Bản nháp chỉ vào Lens của bạn.')}</Text>}</>
        : code ? <>
          {codeExpired ? <Text accessibilityLiveRegion="polite">{t('This code has expired.', 'Mã này đã hết hạn.')}</Text> : <>
            <Text>{t('1. Send this code to the bot in a private chat only, never in a group.', '1. Chỉ gửi mã này cho bot trong tin nhắn riêng, không gửi trong nhóm.')}{'\n'}{t('2. Check the account it shows, then reply OK.', '2. Kiểm tra tài khoản bot hiển thị, rồi trả lời OK.')}</Text>
            <View style={{ alignItems: 'center', gap: 4, padding: 12, borderRadius: 16, backgroundColor: colors.surfaceVariant }}>
              <Text selectable accessibilityLabel={`${t('Code', 'Mã')} ${code.code.split('').join(' ')}`} style={{ fontSize: 26, lineHeight: 36, fontWeight: '700', letterSpacing: 2, color: colors.primary }}>{code.code}</Text>
              <Remaining key={code.code} deadline={code.deadline} onExpired={() => setExpired(code.code)} />
              {copy && <Button contentStyle={button} onPress={() => { setCopied(false); void copy(code.code).then(() => setCopied(true)).catch(() => undefined); }}>{copied ? t('Copied', 'Đã sao chép') : t('Copy code', 'Sao chép mã')}</Button>}
            </View>
            {!botUrl && <Text>{t('Open the Lens bot in Zalo to continue.', 'Mở bot Lens trong Zalo để tiếp tục.')}</Text>}
          </>}
        </> : <>
          <Text>{t('Send schedules to the Lens bot in Zalo. Nothing is added to your calendar until you review and save it.', 'Gửi lịch cho bot Lens trong Zalo. Lịch chỉ được lưu sau khi bạn kiểm tra và xác nhận.')}</Text>
          <Text>{t('Messages you send to the bot, privately or by mentioning it in a group, are processed by Zalo, the Lens server and the AI provider.', 'Tin nhắn bạn gửi cho bot, dù nhắn riêng hay nhắc tên bot trong nhóm, đều được Zalo, máy chủ Lens và nhà cung cấp AI xử lý.')}</Text>
          <Text>{t("The bot's replies in a group are visible to everyone in it.", 'Mọi người trong nhóm đều thấy câu trả lời của bot trong nhóm đó.')}</Text>
          <Text>{t('Lens cannot read your other Zalo chats.', 'Lens không đọc được các cuộc trò chuyện Zalo khác.')}</Text>
        </>}
      {confirming && waiting > 0 && <Text style={{ fontWeight: '600' }}>{t(`Waiting drafts: ${waiting}`, `Bản nháp đang chờ: ${waiting}`)}</Text>}
      {(zalo.failed || openFailed) && <Text accessibilityRole="alert" style={{ color: colors.error }}>{openFailed ? t('Could not open Zalo. Open it yourself and find the bot.', 'Không mở được Zalo. Hãy tự mở Zalo và tìm bot.')
        : zalo.failed === 'limit' ? t('Too many codes. Try again in an hour.', 'Bạn lấy mã quá nhiều lần. Thử lại sau một giờ.')
        : t('That did not work. Check your connection and try again.', 'Chưa thực hiện được. Kiểm tra kết nối rồi thử lại.')}</Text>}
    </KeyboardSafeDialog>
  </>;
}
