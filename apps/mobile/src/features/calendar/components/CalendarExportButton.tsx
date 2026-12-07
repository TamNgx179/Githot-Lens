import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, View } from 'react-native';
import { Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { AuthFailure } from '../../auth/services/session-manager';
import { authManager } from '../../../app/auth-runtime';
import { calendarApi } from '../services/calendar-runtime';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { AppIcon } from '../../../shared/components/AppIcon';
import type { CalendarExport } from '../services/calendar-api';
import { calendarCsv } from '../services/calendar-csv';

export function CalendarExportButton({ generation, deviceSnapshot }: {
  generation: number;
  deviceSnapshot?: CalendarExport | null;
}) {
  const { colors } = useTheme();
  const [visible, setVisible] = useState(false);
  const snapshot = useRef(deviceSnapshot);
  snapshot.current = deviceSnapshot;
  const { t } = usePreferences();
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [scope, setScope] = useState<{ name: string; start: string; end: string; truncated: boolean } | null>(null);
  const running = useRef(false);
  const currentGeneration = useRef(generation);
  currentGeneration.current = generation;

  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  async function run(save: boolean) {
    if (!authManager || running.current || Platform.OS !== 'android') return;
    const manager = authManager;
    const owner = manager.getSnapshot().user?.id;
    if (!owner) return;
    const epoch = manager.sessionEpoch;
    const getSnapshot = async () => {
      if (snapshot.current === undefined) return manager.authorized(calendarApi.exportCached);
      if (!snapshot.current) throw new Error('DEVICE_CALENDAR_UNAVAILABLE');
      return snapshot.current;
    };
    const current = () => mounted.current && manager.sessionEpoch === epoch &&
      manager.getSnapshot().user?.id === owner && currentGeneration.current === generation;
    running.current = true;
    setBusy(true);
    setFeedback('');
    try {
      if (!save) {
        const data = await getSnapshot();
        if (!current() || data.generation !== generation) throw new Error('CALENDAR_CONNECTION_CHANGED');
        setScope({ name: data.calendarName, start: data.startDate, end: data.endDate, truncated: data.truncated });
        return;
      }
      // Defer native initialization while keeping SAF in the native bundle.
      // A development-only async chunk must not block opening Android's picker.
      const { StorageAccessFramework: storage } = require('expo-file-system/legacy') as typeof import('expo-file-system/legacy');
      const target = await storage.requestDirectoryPermissionsAsync();
      if (!target.granted) return;
      if (!current()) throw new Error('CALENDAR_CONNECTION_CHANGED');
      const data = await getSnapshot();
      if (!current() || data.generation !== generation || data.calendarName !== scope?.name ||
          data.startDate !== scope.start || data.endDate !== scope.end || data.truncated !== scope.truncated) {
        setScope(null);
        throw new Error('CALENDAR_CONNECTION_CHANGED');
      }
      const uri = await storage.createFileAsync(target.directoryUri, `Lens-Calendar-${data.startDate}-${data.endDate}.csv`, 'text/csv');
      if (!current()) { await storage.deleteAsync(uri).catch(() => {}); throw new Error('CALENDAR_CONNECTION_CHANGED'); }
      try { await storage.writeAsStringAsync(uri, calendarCsv(data)); }
      catch (error) { await storage.deleteAsync(uri).catch(() => {}); throw error; }
      setFeedback(t('CSV saved.', 'Đã lưu tệp CSV.'));
    } catch (error) {
      if (current()) {
        if (error instanceof AuthFailure && error.status === 404 && deviceSnapshot === undefined) {
          setFeedback(t('Google Calendar export is not available on the server yet.', 'Máy chủ chưa hỗ trợ xuất lịch Google.'));
        } else if (error instanceof AuthFailure && error.code === 'CALENDAR_EXPORT_UNAVAILABLE' ||
          error instanceof Error && error.message === 'DEVICE_CALENDAR_UNAVAILABLE') {
          setFeedback(t('Load the calendar before exporting.', 'Hãy tải lịch trước khi xuất dữ liệu.'));
        } else {
          setFeedback(t('Could not export the saved calendar data.', 'Chưa xuất được dữ liệu lịch đã lưu.'));
        }
      }
    } finally { running.current = false; if (mounted.current) setBusy(false); }
  }

  const label = deviceSnapshot === undefined
    ? t('Export Google Calendar', 'Xuất lịch Google')
    : t('Export device calendar', 'Xuất lịch trên máy');
  const open = () => { setScope(null); setVisible(true); void run(false); };
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open} disabled={Platform.OS !== 'android'}
      style={({ pressed }) => ({ width: 48, minHeight: 48, borderWidth: 1, borderRadius: 14,
        borderColor: colors.outline, alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.surface, opacity: pressed ? 0.7 : 1 })}>
      <AppIcon name="download-outline" color={colors.primary} size={22} />
    </Pressable>
    <KeyboardSafeDialog visible={visible} busy={busy} onClose={() => setVisible(false)} actions={
      <Button mode="contained" loading={busy} disabled={busy} onPress={() => void run(Boolean(scope))}>
        {scope ? t('Save CSV', 'Lưu tệp CSV') : t('Try again', 'Thử lại')}
      </Button>
    }>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text variant="titleLarge" accessibilityRole="header" style={{ flex: 1 }}>{label}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Close export', 'Đóng xuất dữ liệu')}
          disabled={busy} onPress={() => setVisible(false)}
          style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name="close" color={colors.onSurfaceVariant} size={24} />
        </Pressable>
      </View>
      {busy && !scope && <Text accessibilityLiveRegion="polite">{t('Loading export…', 'Đang tải dữ liệu xuất…')}</Text>}
      {scope && <Text>{scope.name}{'\n'}{scope.start} – {scope.end}{'\n'}
        {t('The file contains the events currently loaded by Lens.', 'Tệp gồm các sự kiện Lens đang hiển thị trong phạm vi đã tải.')}
        {scope.truncated ? '\n' + t('Some calendar data is missing.', 'Một phần dữ liệu lịch chưa được tải.') : ''}
      </Text>}
      {feedback !== '' && <Text accessibilityLiveRegion="polite">{feedback}</Text>}
    </KeyboardSafeDialog>
  </>;
}
