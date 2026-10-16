import { useEffect, useRef, useState } from 'react';
import { AppState, Keyboard, Pressable, ScrollView, View, useWindowDimensions, type TextInput as NativeTextInput } from 'react-native';
import { ActivityIndicator, Button, Text, TextInput, useTheme } from 'react-native-paper';
import { randomUUID } from 'expo-crypto';
import { AppIcon } from '../../../shared/components/AppIcon';
import { CalendarDialog } from '../components/CalendarDialog';
import { DatePicker, TimePicker } from '../components/CalendarPickers';
import { GoogleCalendarIcon } from '../components/GoogleCalendarIcon';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useCalendar } from '../hooks/useCalendar';
import { useDeviceCalendar } from '../hooks/useDeviceCalendar';
import { useCalendarSource } from '../hooks/useCalendarSource';
import type { DeviceCalendar } from '../services/device-calendar';
import { dateKey, navigateWeek, parseDate, validateDraft, weekColumns, weekDates, type CalendarDraft, type DraftErrors } from '../model/calendar-model';
import type { CalendarDelete, CalendarItem } from '../services/calendar-api';

export function CalendarScreen() {
  const theme = useTheme(), { t, language } = usePreferences(), { width, fontScale } = useWindowDimensions();
  const [today] = useState(() => dateKey(new Date())), [selected, setSelected] = useState(today);
  const { source, setSource, sourceError } = useCalendarSource();
  const calendar = useCalendar(selected, source === 'google'), device = useDeviceCalendar(selected, source === 'device');
  const primary = theme.colors.primary, muted = theme.colors.onSurfaceVariant;
  const [pane, setPane] = useState<'form' | 'date' | 'jump' | 'start' | 'end' | 'detail' | 'delete' | 'sources' | 'add' | 'manage' | 'device' | 'switch' | 'disconnect' | null>(null);
  const [disconnectSource, setDisconnectSource] = useState<'google' | 'device'>('google');
  const [selection, setSelection] = useState<{ source: 'device'; calendar: DeviceCalendar } | { source: 'google'; id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [save, setSave] = useState<{ id: string; source: 'google' | 'device'; phase: 'saving' | 'recover'; kind?: 'delete'; error?: string } | null>(null);
  const deleteInput = useRef<CalendarDelete | null>(null);
  const saving = save?.phase === 'saving';
  const saveRef = useRef(save); saveRef.current = save;
  const [detail, setDetail] = useState<CalendarItem | null>(null), [editing, setEditing] = useState<CalendarItem | null>(null);
  const [draft, setDraft] = useState<CalendarDraft>({ title: '', date: today, start: '09:00', end: '10:00' });
  const [errors, setErrors] = useState<DraftErrors>({}), [requestId, setRequestId] = useState('');
  const titleRef = useRef<NativeTextInput>(null), columns = weekColumns(Math.min(width, 720) - 24, fontScale);
  const locale = language === 'vi' ? 'vi-VN' : 'en-GB';
  const formatted = (date: string, options: Intl.DateTimeFormatOptions) => parseDate(date)?.toLocaleDateString(locale, options) || date;
  const activeName = source === 'device' ? device.binding?.name : calendar.status?.calendarName;
  const activeZone = source === 'device' ? device.binding?.timezone : calendar.status?.timezone;
  const updatedAt = source === 'device' ? device.updatedAt : calendar.status?.lastSyncedAt;
  const busy = source === 'device' ? device.busy : calendar.busy;
  const activeError = source === 'device' ? device.error : calendar.actionError;
  const syncCode = source === 'google' ? calendar.readError || calendar.status?.error ||
    (calendar.status?.status === 'reconnect_required' ? 'RECONNECT_REQUIRED' : calendar.status?.status === 'permission_required' ? 'PERMISSION_REQUIRED' : calendar.status?.status === 'quota_paused' ? 'QUOTA_PAUSED' : null) : null;
  const needsPermission = Boolean(syncCode && /PERMISSION|RECONNECT|OFFLINE_GRANT/.test(syncCode));
  const quotaPaused = Boolean(syncCode && /QUOTA|RATE_LIMIT|PAUSED/.test(syncCode));
  const [now, setNow] = useState(Date.now);
  const retryAt = calendar.status?.retryAt ? Date.parse(calendar.status.retryAt) : 0;
  useEffect(() => {
    if (source !== 'google' || !Number.isFinite(retryAt) || retryAt <= Date.now()) return;
    setNow(Date.now());
    const timer = setInterval(() => { const time = Date.now(); setNow(time); if (time >= retryAt) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [source, syncCode, retryAt]);
  const coolingDown = Number.isFinite(retryAt) && retryAt > now;
  const syncing = source === 'device' ? device.refreshing : calendar.refreshing;
  const days = weekDates(selected), agenda = (source === 'device' ? device.events : calendar.events).filter(event => event.allDay ? event.date <= selected && event.endDate > selected : event.date === selected)
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start));
  const connected = source === 'device' ? Boolean(device.binding) : calendar.status?.status === 'connected' && Boolean(calendar.status.calendarId);
  const linked = source === 'device' ? Boolean(device.binding) : Boolean(calendar.status && calendar.status.status !== 'disconnected');
  const googleLabel = calendar.status?.accountEmail || (calendar.status?.calendarId?.includes('@') && !calendar.status.calendarId.endsWith('@group.calendar.google.com') ? calendar.status.calendarId : 'Google Calendar');
  const sourceLabel = source === 'device' ? t('Device calendar', 'Lịch trên máy') : googleLabel;
  const stateLabel = busy ? t('Updating…', 'Đang cập nhật…') : needsPermission ? t('Reconnect required', 'Cần cấp lại quyền') :
    quotaPaused ? t('Sync paused', 'Tạm dừng đồng bộ') : syncCode || activeError ? t('Not updated', 'Chưa cập nhật được') :
    !connected ? t('Choose a calendar', 'Chọn lịch để sử dụng') : updatedAt ? `${t('Updated', 'Đã cập nhật')} ${new Date(updatedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}` : t('Waiting for first update', 'Đang chờ cập nhật lần đầu');
  const dateOnOwnRow = width < 380 || fontScale >= 1.3;
  const close = () => {
    if (saveRef.current?.phase === 'saving') return;
    if (pane === 'delete' && saveRef.current?.phase === 'recover' && (source === 'device' || ['failed', 'cancelled'].includes(calendar.operation?.state || ''))) {
      saveRef.current = null; setSave(null); deleteInput.current = null;
    }
    Keyboard.dismiss(); setPane(null);
  };
  const finishSave = () => { saveRef.current = null; setSave(null); deleteInput.current = null; setPane(previous => previous === 'form' || previous === 'delete' ? null : previous); };
  const recoverSave = (error: string) => {
    const current = saveRef.current;
    if (current) { const next = { ...current, phase: 'recover' as const, error }; saveRef.current = next; setSave(next); }
  };
  useEffect(() => {
    if (!save || save.source !== 'google' || !calendar.operation || calendar.operation.clientRequestId !== save.id) return;
    if (calendar.operation.state === 'done' && (calendar.operation.event || calendar.operation.deletedId)) finishSave();
    else if (['failed', 'paused', 'cancelled', 'unknown'].includes(calendar.operation.state) || calendar.operation.state === 'waiting' && calendar.operation.error)
      recoverSave(calendar.operation.error || 'CALENDAR_UNKNOWN_RESULT');
  }, [calendar.operation, save?.id, save?.phase]);
  useEffect(() => {
    if (!saving) return;
    let elapsed = 0, last = Date.now();
    const timer = setInterval(() => { const time = Date.now(); if (AppState.currentState === 'active') elapsed += Math.min(time - last, 1000); last = time;
      if (elapsed >= 30000) { recoverSave('CALENDAR_SAVE_WAITING'); clearInterval(timer); }
    }, 500);
    return () => clearInterval(timer);
  }, [save?.id, saving]);
  const choose = (target: 'date' | 'start' | 'end') => { Keyboard.dismiss(); setPane(target); };
  const confirmSource = async () => {
    if (!selection || confirming) return;
    setConfirming(true);
    try {
      const chosen = selection.source === 'device' ? await device.select(selection.calendar) :
        calendar.status?.status === 'connected' && calendar.status.calendarId === selection.id ? calendar.status : await calendar.select(selection.id);
      if (chosen && await setSource(selection.source)) { setSelection(null); close(); }
    } finally { setConfirming(false); }
  };
  const openDraft = (event?: CalendarItem) => {
    if (!connected) { setPane('add'); return; }
    if (source === 'device' && !device.binding?.writable) { setPane('device'); return; }
    if (source === 'google' && calendar.operation && !['done', 'cancelled', 'failed'].includes(calendar.operation.state)) {
      const pendingSave = { id: calendar.operation.clientRequestId, source, phase: 'recover' as const, error: 'CALENDAR_OPERATION_PENDING' };
      saveRef.current = pendingSave; setSave(pendingSave); setPane('form'); return;
    }
    Keyboard.dismiss(); setSave(null); saveRef.current = null; setEditing(event || null); setRequestId(randomUUID()); setErrors({});
    setDraft(event ? { title: event.title, date: event.date, start: event.start, end: event.end } : { title: '', date: selected, start: '09:00', end: '10:00' }); setPane('form');
  };
  const submit = async () => {
    if (saveRef.current) return;
    const invalid = validateDraft(draft); setErrors(invalid);
    const first = (['title', 'date', 'start', 'end'] as const).find(key => invalid[key]);
    if (first) { if (first === 'title') titleRef.current?.focus(); else choose(first); return; }
    const calendarId = source === 'device' ? device.binding?.id : calendar.status?.calendarId;
    if (!activeZone || !calendarId) return;
    Keyboard.dismiss();
    const input = { ...draft, clientRequestId: requestId, confirmed: true as const, timezone: activeZone,
      calendarId, generation: source === 'device' ? 0 : calendar.status!.generation,
      ...(source === 'device' ? { deviceIdentity: device.binding?.identity } : {}),
      ...(editing ? { eventId: source === 'device' ? editing.nativeId : editing.id, etag: editing.etag } : {}) };
    const next = { id: requestId, source, phase: 'saving' as const }; saveRef.current = next; setSave(next);
    try {
      if (source === 'device') {
        const result = await device.submit(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (result?.saved) finishSave(); else recoverSave(result?.error || 'DEVICE_CALENDAR_UNKNOWN_RESULT');
      } else {
        const result = await calendar.submit(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (!result) recoverSave('CALENDAR_UNKNOWN_RESULT');
      }
    } catch { recoverSave(source === 'device' ? 'DEVICE_CALENDAR_UNKNOWN_RESULT' : 'CALENDAR_UNKNOWN_RESULT'); }
  };
  const removeEvent = async () => {
    if (saveRef.current?.phase === 'saving' || !detail?.editable || !detail.etag) return;
    const calendarId = source === 'device' ? device.binding?.id : calendar.status?.calendarId;
    const eventId = source === 'device' ? detail.nativeId : detail.id;
    if (!calendarId || !eventId) return;
    const input: CalendarDelete = deleteInput.current || { kind: 'delete', clientRequestId: randomUUID(), confirmed: true, calendarId,
      generation: source === 'device' ? 0 : calendar.status!.generation, eventId, etag: detail.etag, ...(source === 'device' ? { deviceIdentity: device.binding?.identity } : {}) };
    deleteInput.current = input;
    const next = { id: input.clientRequestId, source, phase: 'saving' as const, kind: 'delete' as const }; saveRef.current = next; setSave(next);
    try {
      if (source === 'device') {
        const result = await device.remove(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (result?.saved) finishSave(); else recoverSave(result?.error || 'DEVICE_CALENDAR_UNKNOWN_RESULT');
      } else if (!await calendar.submit(input)) recoverSave('CALENDAR_UNKNOWN_RESULT');
    } catch { recoverSave('CALENDAR_UNKNOWN_RESULT'); }
  };
  const message = (code: string) => {
    if (code.includes('DEVICE_CALENDAR')) {
      if (code.includes('PERMISSION') || code.includes('WRITE_REQUIRED')) return t('Allow Calendar access in Android settings, then try again.', 'Cho phép truy cập Lịch trong cài đặt Android rồi thử lại.');
      if (code.includes('READ_ONLY')) return t('Choose a writable calendar to create tasks.', 'Chọn lịch có quyền chỉnh sửa để tạo công việc.');
      if (code.includes('REMOVED') || code.includes('SOURCE_CHANGED')) return t('This calendar is no longer available. Choose a source again.', 'Nguồn lịch đã thay đổi hoặc không còn. Vui lòng chọn lại.');
      if (code.includes('UNKNOWN')) return t('Save not confirmed. Check the device calendar before creating again.', 'Chưa xác nhận lưu. Kiểm tra lịch trên máy trước khi tạo lại.');
      if (code.includes('CONFLICT')) return t('This event changed. Refresh before editing again.', 'Sự kiện đã thay đổi. Làm mới trước khi sửa lại.');
      if (code.includes('REBUILD')) return t('Rebuild the Android app for device calendars.', 'Cần build lại app để dùng lịch trên máy.');
      return t('Cannot access this device calendar. Try again or choose another calendar.', 'Chưa truy cập được lịch trên máy. Thử lại hoặc chọn lịch khác.');
    }
    if (code.includes('NOT_CONFIGURED')) return t('Calendar is not configured on the server yet.', 'Máy chủ chưa được cấu hình Calendar.');
    if (code.includes('REBUILD')) return t('Rebuild the Android app to enable Calendar connection.', 'Cần build lại app Android để kết nối Calendar.');
    if (code.includes('CANCELLED')) return t('Connection cancelled. Your calendar is unchanged.', 'Đã hủy kết nối. Lịch của bạn chưa thay đổi.');
    if (code.includes('CONFLICT')) return t('This event changed elsewhere. Refresh before editing again.', 'Lịch đã được sửa ở nơi khác. Làm mới trước khi sửa lại.');
    if (code.includes('QUOTA') || code.includes('RATE_LIMIT') || code.includes('PAUSED')) return t('Sync is paused to respect usage limits.', 'Đồng bộ đang tạm dừng do giới hạn sử dụng.');
    if (code.includes('DST')) return t('This time is skipped or repeated by daylight saving. Choose another time.', 'Giờ này bị bỏ qua hoặc lặp do đổi giờ mùa hè. Vui lòng chọn giờ khác.');
    if (code.includes('PERMISSION') || code.includes('RECONNECT') || code.includes('OFFLINE_GRANT')) return t('Calendar access needs to be granted again.', 'Cần cấp lại quyền truy cập Calendar.');
    if (code.includes('PENDING')) return t('Check the pending change before creating another.', 'Kiểm tra thay đổi đang xử lý trước khi tạo thêm.');
    if (code === 'CALENDAR_SYNC_WAITING') return t('The update is taking longer. Your events are still shown. Try again shortly.', 'Cập nhật đang mất nhiều thời gian. Lịch cũ vẫn được giữ. Bạn có thể thử lại sau.');
    if (code === 'CALENDAR_SAVE_WAITING') return t('Still waiting for confirmation. Closing does not cancel this request.', 'Vẫn đang chờ xác nhận. Đóng cửa sổ không hủy yêu cầu.');
    if (code.includes('UNKNOWN_RESULT')) return t('The result is not confirmed. Check its status before repeating this action.', 'Chưa xác nhận được kết quả. Kiểm tra trạng thái trước khi thực hiện lại.');
    return t('Could not complete the request. Check your connection and try again.', 'Chưa hoàn tất yêu cầu. Kiểm tra kết nối rồi thử lại.');
  };
  const iconButton = (name: string, label: string, onPress: () => void, disabled = false) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: disabled ? .45 : pressed ? .6 : 1 })}><AppIcon name={name} color={primary} size={20} /></Pressable>;
  const fieldError = (error: DraftErrors[keyof CalendarDraft]) => error === 'order' ? t('End must be after start.', 'Giờ kết thúc phải sau giờ bắt đầu.') :
    error === 'date' ? t('Choose a date from 2026 to 2100.', 'Chọn ngày từ năm 2026 đến 2100.') : t('Check this field.', 'Vui lòng kiểm tra ô này.');
  return <>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 12, paddingBottom: 16, gap: 10, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}><View style={{ flex: 1, gap: 2 }}>
        <Text accessibilityRole="header" style={{ fontSize: 26, lineHeight: 34, fontWeight: '700' }}>{t('Calendar', 'Lịch')}</Text>
        <Text style={{ color: muted, fontSize: 13, lineHeight: 19 }}>{t('A little space for your day.', 'Sắp xếp ngày của bạn nhẹ nhàng hơn.')}</Text>
      </View></View>
      {linked ? <Pressable accessibilityRole="button" accessibilityLabel={sourceLabel} accessibilityHint={t('Manage or change this calendar', 'Quản lý hoặc thay đổi lịch này')}
        onPress={() => setPane('manage')} style={({ pressed }) => ({ width: '100%', minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, gap: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 14,
          borderWidth: 1, borderColor: theme.colors.outline, backgroundColor: theme.colors.surface, opacity: pressed ? .7 : 1 })}>
        {source === 'google' ? <GoogleCalendarIcon size={20} /> : <AppIcon name="calendar-month-outline" color={primary} size={20} />}
        <Text style={{ flex: 1, flexShrink: 1, color: primary, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>{sourceLabel}</Text>
        <AppIcon name="chevron-down" color={primary} size={18} />
      </Pressable> : <Button mode="contained" style={{ width: '100%' }} contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Add', 'Thêm')}</Button>}
      {sourceError && <Text style={{ color: theme.colors.error }}>{t('Could not save calendar choice. Try again.', 'Chưa lưu được lựa chọn lịch. Vui lòng thử lại.')}</Text>}
      {activeError && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{message(activeError)}</Text>}
      {syncCode && <View style={{ paddingHorizontal: 12, paddingVertical: 8, gap: 4, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <AppIcon name="information-outline" size={18} color={primary} />
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 130, color: theme.colors.onSurfaceVariant, fontSize: 13 }}>{needsPermission ? t('Calendar access needs renewal', 'Cần cấp lại quyền truy cập lịch') : quotaPaused ? t('Sync temporarily paused', 'Đồng bộ đang tạm dừng') : t('Could not update calendar', 'Chưa cập nhật được lịch')}</Text>
          {needsPermission ? <Button compact disabled={busy} onPress={() => setPane('sources')}>{t('Reconnect', 'Cấp lại quyền')}</Button> :
            (!quotaPaused || Number.isFinite(retryAt) && retryAt > 0) && <Button compact disabled={busy || coolingDown} onPress={() => void calendar.refresh()}>{t('Try again', 'Thử lại')}</Button>}
        </View>
        {quotaPaused && <Text style={{ color: muted, fontSize: 12 }}>{retryAt > 0 ? `${t('Next check after', 'Có thể thử lại sau')} ${new Date(retryAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : t('Waiting for the service limit to reset.', 'Đang chờ hạn mức dịch vụ được khôi phục.')}</Text>}
      </View>}
      {source === 'google' && calendar.operation && calendar.operation.state !== 'done' && !saving && <View style={{ padding: 12, gap: 4, borderRadius: 12, backgroundColor: theme.colors.primaryContainer }}>
        <Text accessibilityLiveRegion="polite">{calendar.operation.state === 'done' ? t('Saved to Google Calendar.', 'Đã lưu vào Google Calendar.') :
          calendar.operation.state === 'cancelled' ? t('The change was cancelled. Review your calendar before trying again.', 'Thay đổi đã được hủy. Kiểm tra lịch trước khi thử lại.') :
          ['failed', 'paused'].includes(calendar.operation.state) ? message(calendar.operation.error || 'CALENDAR_UNAVAILABLE') : t('Checking your confirmed change…', 'Đang kiểm tra thay đổi đã xác nhận…')}</Text>
        {calendar.operation.state !== 'done' && <Button compact onPress={() => void calendar.retryOperation()}>{t('Check status', 'Kiểm tra trạng thái')}</Button>}
      </View>}
      <View style={{ backgroundColor: theme.colors.surface, borderRadius: 18, paddingVertical: 8, gap: 4 }}>
        <View style={{ marginHorizontal: 8, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', rowGap: 4 }}>
          <View style={{ flexBasis: dateOnOwnRow ? '100%' : undefined, alignItems: 'flex-start' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Jump to date', 'Chọn ngày để xem lịch')} accessibilityHint={t('Open month and year picker', 'Mở lịch để chọn ngày, tháng và năm')}
            onPress={() => setPane('jump')} style={({ pressed }) => ({ minHeight: 48, justifyContent: 'center', opacity: pressed ? .7 : 1 })}>
            <View style={{ minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, paddingVertical: 6, borderRadius: 10,
              borderWidth: 1, borderColor: theme.colors.outline, backgroundColor: theme.colors.surfaceVariant }}>
              <AppIcon name="calendar-month-outline" color={primary} size={16} />
              <Text style={{ color: primary, fontWeight: '600', fontSize: 13 }}>{formatted(selected, { month: 'short', year: 'numeric' })}</Text>
              <AppIcon name="chevron-down" color={primary} size={14} />
            </View>
          </Pressable></View>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flex: dateOnOwnRow ? 1 : undefined }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Today', 'Hôm nay')} onPress={() => setSelected(today)}
            style={({ pressed }) => ({ minHeight: 48, minWidth: 68, paddingHorizontal: 6, justifyContent: 'center', alignItems: 'center', opacity: pressed ? .7 : 1 })}>
            <Text style={{ fontSize: 13, fontWeight: '600', color: primary }}>{t('Today', 'Hôm nay')}</Text>
          </Pressable>
          {iconButton('chevron-left', t('Previous week', 'Tuần trước'), () => setSelected(navigateWeek(selected, -1)))}
          {iconButton('chevron-right', t('Next week', 'Tuần sau'), () => setSelected(navigateWeek(selected, 1)))}
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {days.map(day => <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: day === selected }} accessibilityLabel={formatted(day, { weekday: 'long', day: 'numeric', month: 'long' })}
            onPress={() => setSelected(day)} style={({ pressed }) => ({ width: `${100 / columns}%`, minHeight: 56, padding: 2, opacity: pressed ? .7 : 1 })}>
            <View style={{ flex: 1, paddingVertical: 4, gap: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: day === selected ? primary : theme.colors.surfaceVariant }}>
              <Text style={{ fontSize: 11, color: day === selected ? theme.colors.onPrimary : muted }}>{formatted(day, { weekday: 'short' })}</Text>
              <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: '700', color: day === selected ? theme.colors.onPrimary : theme.colors.onSurface }}>{parseDate(day)!.getDate()}</Text>
            </View>
          </Pressable>)}
        </View>
      </View>
      <View style={{ padding: 10, gap: 8, borderRadius: 18, backgroundColor: theme.colors.surface }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text accessibilityRole="header" style={{ flex: 1, fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{formatted(selected, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
        {iconButton('refresh', t('Refresh calendar', 'Làm mới lịch'), () => { if (source === 'device') void device.refresh(); else void calendar.refresh(); }, Boolean(syncing))}</View>
      {syncing && <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ActivityIndicator size={16} accessibilityLabel={t('Syncing calendar', 'Đang đồng bộ lịch')} />
        <Text style={{ fontSize: 12, color: muted }}>{t('Updating events…', 'Đang cập nhật lịch…')}</Text>
      </View>}
      {agenda.map(event => <Pressable key={event.id} accessibilityRole="button" accessibilityLabel={`${event.title}, ${event.allDay ? t('All day', 'Cả ngày') : event.start}, ${t('View details', 'Xem chi tiết')}`}
        onPress={() => { setDetail(event); setPane('detail'); }} style={({ pressed }) => ({ padding: 12, gap: 4, minHeight: 64, borderRadius: 12,
          borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant, opacity: pressed ? .75 : 1 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, color: primary, fontSize: 13, lineHeight: 19, fontWeight: '600' }}>{event.allDay ? t('All day', 'Cả ngày') : `${event.start} – ${event.end}`}</Text>
          {syncing ? <ActivityIndicator size={14} /> : <AppIcon name="chevron-right" size={16} color={primary} />}
        </View>
        <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: '600' }}>{event.title || t('Untitled event', 'Sự kiện chưa đặt tên')}</Text>
        {Boolean(event.location) && <Text style={{ color: muted, fontSize: 12, lineHeight: 18 }} numberOfLines={1}>{event.location}</Text>}
      </Pressable>)}
      {!agenda.length && <View style={{ paddingVertical: 8, gap: 8, alignItems: 'center' }}>
        <AppIcon name="calendar-month-outline" size={24} color={primary} />
        <Text style={{ textAlign: 'center', color: muted }}>{connected ? t('No events loaded', 'Chưa có công việc được tải') : t('Choose a calendar to get started', 'Chọn lịch để bắt đầu')}</Text>
      </View>}
      {connected && source === 'device' && !device.binding?.writable && <Text style={{ color: muted, textAlign: 'center', fontSize: 12 }}>{t('Read-only calendar', 'Lịch chỉ xem')}</Text>}
      {connected && <Pressable accessibilityRole="button" accessibilityLabel={t('Create task', 'Tạo công việc')}
        accessibilityState={{ disabled: busy || source === 'device' && !device.binding?.writable }}
        disabled={busy || source === 'device' && !device.binding?.writable} onPress={() => openDraft()}
        style={({ pressed }) => ({ minHeight: 48, padding: 10, borderRadius: 12, borderWidth: 1.25, borderStyle: 'dashed',
          borderColor: busy || source === 'device' && !device.binding?.writable ? theme.colors.outlineVariant : primary,
          backgroundColor: pressed ? theme.colors.surfaceVariant : theme.colors.surface, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', gap: 8 })}>
        <AppIcon name="plus" size={18} color={busy || source === 'device' && !device.binding?.writable ? muted : primary} />
        <Text style={{ color: busy || source === 'device' && !device.binding?.writable ? muted : primary, fontSize: 13, lineHeight: 20, fontWeight: '600', textAlign: 'center', flexShrink: 1 }}>{t('Create task', 'Tạo công việc')}</Text>
      </Pressable>}
      {!connected && <Button mode="contained-tonal" contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Choose calendar', 'Chọn lịch')}</Button>}
      </View>
    </ScrollView>
    {pane && <CalendarDialog savingLabel={saving ? save.kind === 'delete' ? t('Deleting event…', 'Đang xóa sự kiện…') : save.source === 'google' ? t('Saving to Google Calendar…', 'Đang lưu vào Google Calendar…') : t('Saving to device calendar…', 'Đang lưu vào lịch trên máy…') : undefined}
      onClose={() => ['date', 'start', 'end'].includes(pane) ? setPane('form') : close()} actions={pane === 'detail' ? <>
      {detail?.editable && <Button mode="contained-tonal" style={{ flex: 1, minWidth: 120 }} icon="pencil-outline" contentStyle={{ minHeight: 48 }} onPress={() => openDraft(detail)}>{t('Edit', 'Chỉnh sửa')}</Button>}
      {detail?.editable && detail.etag && <Button mode="contained" buttonColor={theme.colors.error} textColor={theme.colors.onError} style={{ flex: 1, minWidth: 140 }} disabled={busy || Boolean(save && save.kind !== 'delete')} icon="delete-outline" contentStyle={{ minHeight: 48 }} onPress={() => { if (!save) deleteInput.current = null; setPane('delete'); }}>{t('Delete event', 'Xóa sự kiện')}</Button>}
    </> : ['sources', 'add', 'device', 'manage'].includes(pane) ? <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={close}>{t('Close', 'Đóng')}</Button> : undefined}>
      {pane === 'jump' && <DatePicker value={selected} onCancel={close} onConfirm={date => { setSelected(date); close(); }} />}
      {pane === 'delete' && <>
        <Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700' }}>{t('Delete event?', 'Xóa sự kiện?')}</Text>
        <Text>{detail?.title}</Text>
        <Text style={{ color: muted }}>{t('This event will also be deleted from', 'Sự kiện cũng sẽ bị xóa khỏi')} {source === 'device' ? `${t('Device calendar', 'Lịch trên máy')} · ${activeName}` : `Google Calendar · ${googleLabel}`}.</Text>
        {save?.phase === 'recover' && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{message(save.error || 'CALENDAR_UNKNOWN_RESULT')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" onPress={close}>{t('Cancel', 'Hủy')}</Button>
          {!save && <Button mode="contained" buttonColor={theme.colors.error} disabled={busy} onPress={() => void removeEvent()}>{t('Confirm delete', 'Xác nhận xóa')}</Button>}
          {save?.phase === 'recover' && <Button disabled={busy} mode="contained" onPress={() => { if (source === 'google') void calendar.retryOperation(); else void removeEvent(); }}>{t('Check status', 'Kiểm tra trạng thái')}</Button>}
        </View>
      </>}
      {pane === 'add' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Choose calendar', 'Chọn lịch')}</Text>
        <Button mode="outlined" icon="calendar-month-outline" contentStyle={{ minHeight: 48 }} onPress={() => { setPane('device'); void device.showCalendars(); }}>{t('Device calendar', 'Lịch trên máy')}{device.binding ? ` · ${device.binding.name}` : ''}</Button>
        <Button mode="outlined" icon={() => <GoogleCalendarIcon />} contentStyle={{ minHeight: 48 }} onPress={() => { setPane('sources'); if (calendar.status?.status === 'connected') void calendar.showCalendars(); else void calendar.inspect(); }}>Google Calendar</Button>
      </>}
      {pane === 'manage' && <>
        <Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700' }}>{t('Calendar settings', 'Quản lý lịch')}</Text>
        <View style={{ padding: 12, gap: 10, borderRadius: 16, backgroundColor: theme.colors.surfaceVariant }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            {source === 'google' ? <GoogleCalendarIcon /> : <AppIcon name="calendar-month-outline" color={primary} size={24} />}
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: primary, fontWeight: '700' }}>{source === 'google' ? 'Google Calendar' : t('Device calendar', 'Lịch trên máy')}</Text>
              <Text selectable style={{ color: theme.colors.onSurface, fontSize: 14 }}>{source === 'google' ? googleLabel : activeName}</Text>
            </View>
          </View>
          {source === 'google' && activeName && activeName !== googleLabel && <Text style={{ color: muted, fontSize: 13 }}>{t('Selected calendar:', 'Lịch đang dùng:')} {activeName}</Text>}
          <Text accessibilityLiveRegion="polite" style={{ color: muted, fontSize: 12 }}>{stateLabel}</Text>
        </View>
        <Button mode="contained-tonal" icon={() => <AppIcon name="calendar-month-outline" size={18} color={primary} />} contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Change calendar', 'Đổi lịch')}</Button>
        <Button mode="outlined" icon="logout" textColor={theme.colors.error} style={{ borderColor: theme.colors.error }} contentStyle={{ minHeight: 48 }} onPress={() => { setDisconnectSource(source); setPane('disconnect'); }}>{t('Disconnect', 'Ngắt liên kết')}</Button>
      </>}
      {pane === 'device' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Device calendar', 'Lịch trên máy')}</Text>
        <Text style={{ color: muted }}>{t('Choose a calendar already on this device.', 'Chọn lịch có sẵn trên máy.')}</Text>
        {device.busy && <ActivityIndicator />}
        {device.error && <Text style={{ color: theme.colors.error }}>{message(device.error)}</Text>}
        {!device.busy && !device.options.length && <Text>{t('No available calendars. Add a calendar in your device calendar app, or allow Calendar access and try again.', 'Chưa có lịch khả dụng. Thêm lịch trong ứng dụng lịch của máy hoặc cấp quyền Lịch rồi thử lại.')}</Text>}
        {device.options.map(option => <Button key={option.id} disabled={device.busy} mode={device.binding?.id === option.id ? 'contained-tonal' : 'outlined'} contentStyle={{ minHeight: 48 }} onPress={() => { setSelection({ source: 'device', calendar: option }); setPane('switch'); }}>
          {option.name}{option.localOnly ? t(' · local only', ' · chỉ trên máy') : ''}{!option.writable ? t(' · read only', ' · chỉ xem') : ''}
        </Button>)}
        <Button disabled={device.busy} onPress={() => void device.showCalendars()}>{t('Reload', 'Tải lại')}</Button>
        {device.binding && <Button textColor={theme.colors.error} onPress={() => { setDisconnectSource('device'); setPane('disconnect'); }}>{t('Disconnect device calendar', 'Ngắt liên kết lịch máy')}</Button>}
      </>}
      {pane === 'switch' && selection && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Use this calendar?', 'Dùng lịch này?')}</Text>
        <Text style={{ fontWeight: '600' }}>{selection.source === 'device' ? selection.calendar.name : selection.name}</Text>
        <Text style={{ color: muted }}>{t('Existing events stay unchanged.', 'Các sự kiện hiện có vẫn giữ nguyên.')}</Text>
        {(device.error || calendar.error) && <Text style={{ color: theme.colors.error }}>{message((selection.source === 'device' ? device.error : calendar.error) || 'CALENDAR_UNAVAILABLE')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" disabled={confirming} onPress={() => { setSelection(null); setPane('add'); }}>{t('Cancel', 'Hủy')}</Button>
          <Button mode="contained" disabled={confirming} loading={confirming} onPress={() => void confirmSource()}>{t('Confirm', 'Xác nhận')}</Button>
        </View>
      </>}
      {pane === 'disconnect' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Disconnect calendar?', 'Ngắt liên kết lịch?')}</Text>
        <Text>{t('Lens will stop using this source. Events and the account on your device stay unchanged.', 'Lens sẽ ngừng dùng nguồn lịch này. Sự kiện và tài khoản trên máy vẫn được giữ nguyên.')}</Text>
        {(disconnectSource === 'device' ? device.error : calendar.error) && <Text style={{ color: theme.colors.error }}>{message((disconnectSource === 'device' ? device.error : calendar.error)!)}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" onPress={close}>{t('Cancel', 'Hủy')}</Button>
          <Button mode="contained" buttonColor={theme.colors.error} disabled={calendar.busy || device.busy || confirming} onPress={() => { setConfirming(true); void (disconnectSource === 'device' ? device.disconnect() : calendar.disconnect()).then(done => { if (done) close(); }).finally(() => setConfirming(false)); }}>{t('Confirm disconnect', 'Xác nhận ngắt')}</Button>
        </View>
      </>}
      {pane === 'detail' && detail && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="titleLarge" accessibilityRole="header" style={{ flex: 1, fontWeight: '700' }}>{detail.title || t('Untitled event', 'Sự kiện chưa đặt tên')}</Text>
          {iconButton('close', t('Close', 'Đóng'), close)}
        </View>
        <View style={{ padding: 12, borderRadius: 12, gap: 6, backgroundColor: theme.colors.surfaceVariant }}>
          <Text>{formatted(detail.date, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</Text>
          <Text style={{ color: primary, fontWeight: '600' }}>{detail.allDay ? t('All day', 'Cả ngày') : `${detail.start} – ${detail.end}`}</Text>
          {activeZone && <Text style={{ color: muted, fontSize: 12 }}>{activeZone}</Text>}
        </View>
        {Boolean(detail.location) && <Text>{detail.location}</Text>}{Boolean(detail.note) && <Text style={{ color: muted }}>{detail.note}</Text>}
        {!detail.editable && <Text style={{ color: muted, fontSize: 12 }}>{t('Edit this event in its calendar app.', 'Chỉnh sửa sự kiện này trong ứng dụng lịch của nguồn.')}</Text>}
      </>}
      {pane === 'sources' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>Google Calendar</Text>
        {calendar.status?.status === 'connected' && !needsPermission && <Text style={{ color: primary, fontWeight: '600' }}>{t('Connected', 'Đã liên kết')}{calendar.status.calendarName ? ` · ${calendar.status.calendarName}` : ''}</Text>}
        {(calendar.status?.status !== 'connected' || needsPermission) && <Text style={{ color: muted }}>{t('View and create events on a calendar you own. Calendar data is not sent to AI.', 'Xem và tạo sự kiện trên lịch bạn sở hữu. Dữ liệu lịch không gửi cho AI.')}</Text>}
        {(calendar.status?.status !== 'connected' || needsPermission) && <Button mode="contained" disabled={calendar.busy} loading={calendar.busy} icon={() => <GoogleCalendarIcon />} contentStyle={{ minHeight: 48 }} onPress={() => void calendar.connect()}>{t('Connect Google Calendar', 'Kết nối Google Calendar')}</Button>}
        {calendar.status?.status === 'connected' && !needsPermission && <Button onPress={() => void calendar.showCalendars()}>{t('Choose calendar', 'Chọn lịch')}</Button>}
        {calendar.options.map(option => <Button key={option.id} mode={calendar.status?.calendarId === option.id ? 'contained-tonal' : 'outlined'} contentStyle={{ minHeight: 48 }} onPress={() => { setSelection({ source: 'google', id: option.id, name: option.name }); setPane('switch'); }}>{option.name}</Button>)}
        {calendar.page && <Button onPress={() => void calendar.moreCalendars()}>{t('More calendars', 'Xem thêm lịch')}</Button>}
        {calendar.status && calendar.status.status !== 'disconnected' && <Button textColor={theme.colors.error} onPress={() => { setDisconnectSource('google'); setPane('disconnect'); }}>{t('Disconnect from Lens', 'Ngắt kết nối với Lens')}</Button>}
        {calendar.error && <Text style={{ color: theme.colors.error }}>{message(calendar.error)}</Text>}
      </>}
      {pane === 'form' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{editing ? t('Edit event', 'Sửa sự kiện') : t('Create event', 'Tạo sự kiện')}</Text>
        <Text style={{ color: muted, fontSize: 12 }}>{t('Confirm to save to', 'Xác nhận để lưu vào')} {activeName} · {source === 'device' ? t('Device calendar', 'Lịch trên máy') : 'Google Calendar'}.</Text>
        <View style={{ gap: 4 }}><Text>{t('Title', 'Tiêu đề')}</Text>
          <TextInput ref={titleRef} mode="outlined" dense value={draft.title} editable={!save} keyboardType="default" autoCapitalize="sentences" accessibilityLabel={t('Title', 'Tiêu đề')} placeholder={t('For example: Project discussion', 'Ví dụ: Trao đổi dự án')}
            error={Boolean(errors.title)} onChangeText={title => setDraft(previous => ({ ...previous, title }))} returnKeyType="done" onSubmitEditing={() => Keyboard.dismiss()}
            style={{ backgroundColor: theme.colors.surfaceVariant }} outlineStyle={{ borderRadius: 12 }} />
          {errors.title && <Text style={{ color: theme.colors.error }}>{fieldError(errors.title)}</Text>}
        </View>
        <Text>{t('Date', 'Ngày')}</Text><Button mode="outlined" disabled={Boolean(save)} icon="calendar-month-outline" contentStyle={{ minHeight: 48 }} onPress={() => choose('date')}>{formatted(draft.date, { day: 'numeric', month: 'short', year: 'numeric' })}</Button>
        {errors.date && <Text style={{ color: theme.colors.error }}>{fieldError(errors.date)}</Text>}
        <View style={{ flexDirection: 'row', borderWidth: 1, borderColor: errors.start || errors.end ? theme.colors.error : theme.colors.outline, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
          {(['start', 'end'] as const).map((key, index) => <Pressable key={key} disabled={Boolean(save)} accessibilityState={{ disabled: Boolean(save) }} accessibilityRole="button" accessibilityLabel={key === 'start' ? t('Choose start time', 'Chọn giờ bắt đầu') : t('Choose end time', 'Chọn giờ kết thúc')}
            onPress={() => choose(key)} style={{ flex: 1, minHeight: 64, padding: 12, gap: 4, borderLeftWidth: index ? 1 : 0, borderLeftColor: theme.colors.outlineVariant }}>
            <Text style={{ color: muted, fontSize: 12 }}>{key === 'start' ? t('Start', 'Bắt đầu') : t('End', 'Kết thúc')}</Text><Text style={{ color: primary, fontWeight: '600' }}>{draft[key]}</Text>
          </Pressable>)}
        </View>
        {(errors.start || errors.end) && <Text style={{ color: theme.colors.error }}>{fieldError(errors.start || errors.end)}</Text>}
        {save?.phase === 'recover' && <View style={{ gap: 8, padding: 12, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
          <Text accessibilityLiveRegion="polite">{save.error === 'CALENDAR_SAVE_WAITING' ? t('Still waiting for confirmation. Closing does not cancel the request. Do not create it again.', 'Vẫn đang chờ xác nhận. Đóng cửa sổ không hủy yêu cầu. Đừng tạo lại để tránh trùng lịch.') : message(save.error || 'CALENDAR_UNKNOWN_RESULT')}</Text>
          {save.source === 'google' && <Button disabled={busy} onPress={async () => { await calendar.retryOperation(); }}>{t('Check status', 'Kiểm tra trạng thái')}</Button>}
        </View>}
        {!save && <Button mode="contained" disabled={busy} contentStyle={{ minHeight: 48 }} onPress={() => void submit()}>{editing ? t('Confirm changes', 'Xác nhận thay đổi') : t('Confirm and create', 'Xác nhận tạo lịch')}</Button>}
        <Button contentStyle={{ minHeight: 48 }} onPress={close}>{t('Cancel', 'Hủy')}</Button>
      </>}
      {pane === 'date' && <DatePicker value={draft.date} onCancel={() => setPane('form')} onConfirm={date => { setDraft(previous => ({ ...previous, date })); setPane('form'); }} />}
      {(pane === 'start' || pane === 'end') && <TimePicker key={pane} value={draft[pane]} label={pane === 'start' ? t('Start time', 'Giờ bắt đầu') : t('End time', 'Giờ kết thúc')}
        onCancel={() => setPane('form')} onConfirm={time => { setDraft(previous => ({ ...previous, [pane]: time })); setPane('form'); }} />}
    </CalendarDialog>}
  </>;
}
