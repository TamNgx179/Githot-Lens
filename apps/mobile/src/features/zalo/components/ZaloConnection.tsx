import { useState } from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { AppIcon } from '../../../shared/components/AppIcon';
import { Button } from '../../../shared/components/DepthControls';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useAuth } from '../../auth/context/AuthProvider';
import { useZaloConnection } from '../hooks/useZalo';
import { openZaloBot } from '../services/zalo-api';

export function ZaloConnection() {
  const { manager, user } = useAuth();
  return user ? <Connection key={`${user.id}:${manager.sessionEpoch}`} /> : null;
}
function Connection() {
  const zalo = useZaloConnection(), { t } = usePreferences(), theme = useTheme(), { colors } = theme;
  const [open, setOpen] = useState(false), [confirming, setConfirming] = useState(false), [openFailed, setOpenFailed] = useState(false);
  const { status } = zalo;
  if (!status?.available) return null;
  const link = status.link, name = link?.displayName, waiting = status.pendingDrafts;
  const state = link ? name ? t(`Connected as ${name}`, `Đã kết nối: ${name}`) : t('Connected', 'Đã kết nối') : t('Not connected', 'Chưa kết nối');
  const close = () => { if (zalo.busy) return; setOpen(false); setConfirming(false); setOpenFailed(false); zalo.clearFailure(); };
  const { botUrl } = status;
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
    {botUrl && <Button mode="contained" contentStyle={button} onPress={() => { setOpenFailed(false); void openZaloBot(botUrl, url => Linking.openURL(url)).catch(() => setOpenFailed(true)); }}>{t('Open Zalo', 'Mở Zalo')}</Button>}
  </>;
  return <>
    <Text variant="titleSmall" style={{ paddingHorizontal: 4, marginTop: 4, letterSpacing: .7, fontSize: 12 }}>{t('CONNECTIONS', 'KẾT NỐI')}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel={`Zalo, ${state}`} onPress={() => setOpen(true)}
      style={({ pressed }) => ({ ...surfaceDepth(theme.dark, 'card'), minHeight: 56, borderRadius: 26, paddingHorizontal: 14, paddingVertical: 10, gap: 12, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, opacity: pressed ? .65 : 1 })}>
      <AppIcon name="chat-outline" size={20} color={colors.primary} />
      <View style={{ flex: 1, gap: 2 }}><Text>Zalo</Text><Text variant="bodySmall" numberOfLines={1} style={{ color: colors.onSurfaceVariant }}>{state}</Text></View>
      <AppIcon name="chevron-right" size={18} color={colors.primary} />
    </Pressable>
    <KeyboardSafeDialog visible={open} busy={zalo.busy} onClose={close} actions={actions} actionsLayout="row">
      <Text variant="titleLarge" accessibilityRole="header">{confirming && link ? t('Disconnect Zalo?', 'Ngắt kết nối Zalo?') : link ? 'Zalo' : t('Connect Zalo', 'Kết nối Zalo')}</Text>
      {link ? <><Text accessibilityLiveRegion="polite">{confirming
        ? t('Waiting drafts will be deleted. Events already in your calendar stay.', 'Các bản nháp đang chờ sẽ bị xóa. Sự kiện đã lưu vào lịch vẫn còn.')
        : `${state}. ${t('Send the bot a schedule, check its answer and reply OK to save it, or HỦY to drop it. It goes to Google Calendar if connected, otherwise to the device calendar when you open Lens.', 'Gửi lịch cho bot, xem lại rồi trả lời OK để lưu hoặc HỦY để bỏ. Lịch vào Google Calendar nếu đã kết nối, nếu chưa thì vào lịch máy khi bạn mở Lens.')}`}</Text>
        {!confirming && <Text>{t('In a group, type @ and pick the bot, then write the event. Add members\' emails to give them the draft in their own Lens too.', 'Trong nhóm, gõ @ rồi chọn bot và viết nội dung lịch. Ghi thêm email của thành viên để họ cũng nhận bản nháp trong Lens của họ.')}</Text>}</>
        : <>
          <Text>{t('1. Send the Lens bot any message in Zalo.', '1. Nhắn cho bot Lens trong Zalo một câu bất kỳ.')}{'\n'}{t('2. Tap the link it sends back, then confirm here.', '2. Bấm link bot gửi lại, rồi xác nhận trong app.')}</Text>
          <Text>{t('Send the bot a schedule, check its answer and reply OK. It goes to Google Calendar if connected, otherwise to the device calendar when you open Lens.', 'Gửi lịch cho bot, xem lại rồi trả lời OK. Lịch vào Google Calendar nếu đã kết nối, nếu chưa thì vào lịch máy khi bạn mở Lens.')}</Text>
          <Text>{t('Messages you send to the bot, privately or by mentioning it in a group, are processed by Zalo, the Lens server and the AI provider.', 'Tin nhắn bạn gửi cho bot, dù nhắn riêng hay nhắc tên bot trong nhóm, đều được Zalo, máy chủ Lens và nhà cung cấp AI xử lý.')}</Text>
          <Text>{t("The bot's replies in a group are visible to everyone in it.", 'Mọi người trong nhóm đều thấy câu trả lời của bot trong nhóm đó.')}</Text>
          <Text>{t('Lens cannot read your other Zalo chats.', 'Lens không đọc được các cuộc trò chuyện Zalo khác.')}</Text>
        </>}
      {!confirming && status.repliesPaused && <Text accessibilityRole="alert" style={{ fontWeight: '600' }}>{link ? t('The bot has used up its Zalo messages for now and cannot answer. You can still send schedules; they wait in Calendar.', 'Bot tạm hết lượt tin nhắn Zalo nên chưa trả lời được. Bạn vẫn gửi lịch được, lịch sẽ chờ trong mục Lịch.') : t('The bot has used up its Zalo messages for now, so it cannot send the connection link. Try again later.', 'Bot tạm hết lượt tin nhắn Zalo nên chưa gửi được link kết nối. Hãy thử lại sau.')}</Text>}
      {confirming && waiting > 0 && <Text style={{ fontWeight: '600' }}>{t(`Waiting drafts: ${waiting}`, `Bản nháp đang chờ: ${waiting}`)}</Text>}
      {(zalo.failed || openFailed) && <Text accessibilityRole="alert" style={{ color: colors.error }}>{openFailed ? t('Could not open Zalo. Open it yourself and find the bot.', 'Không mở được Zalo. Hãy tự mở Zalo và tìm bot.')
        : t('That did not work. Check your connection and try again.', 'Chưa thực hiện được. Kiểm tra kết nối rồi thử lại.')}</Text>}
    </KeyboardSafeDialog>
  </>;
}
