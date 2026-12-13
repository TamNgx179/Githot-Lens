import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
// Supplemental source security boundaries only. Native QA is separate evidence.
const read = (path: string) => readFileSync(resolve(__dirname,'../../../',path),'utf8');
const screen = read('features/calendar/screens/CalendarScreen.tsx'), hook = read('features/calendar/hooks/useCalendar.ts');
it('retains Calendar route alongside the integrated Documents route', () => { const route=read('app/navigation/MainNavigator.tsx'); expect(route).toContain('component={CalendarScreen}'); expect(route).toContain('name="Documents" component={IntegratedDocumentsScreen}'); });
it('registers the refresh icon in the existing icon set', () => { const icons = read('shared/components/AppIcon.tsx'); expect(icons).toContain('refresh: RefreshCw'); expect(icons).toContain("lucide-react-native/icons/refresh-cw"); });
it('removes sample data and fabricated counts and places connect below subtitle', () => {
  expect(screen).not.toMatch(/\b(?:sample|preview)\b|count \|\|/i); expect(read('features/calendar/model/calendar-model.ts')).not.toContain('sampleEvents');
  expect(screen.indexOf('A little space for your day.')).toBeLessThan(screen.indexOf('Connect Google Calendar'));
  expect(screen).toContain('days.map(day =>');
});
it('has permanent field label, example, errors and explicit provider confirmation', () => {
  expect(screen).toContain('accessibilityLabel={t(\'Title\', \'Tiêu đề\')}'); expect(screen).toContain('For example: Project discussion');
  expect(screen).toContain('error={Boolean(errors.title)}'); expect(screen).toContain('titleRef.current?.focus()'); expect(screen).toContain('confirmed: true');
  expect(screen).toContain('Xác nhận tạo lịch'); expect(screen).toContain('Xác nhận thay đổi');
});
it('uses compact source details, existing tokens, clear errors and no fake success', () => {
  expect(screen).toContain('Boolean(detail.location)'); expect(screen).toContain('Boolean(detail.note)'); expect(screen).toContain("calendar.operation.state === 'done'");
  expect(screen).toContain('<CalendarRecoveryNotice');
  expect(read('features/calendar/model/calendar-recovery.ts')).toContain("operation.state === 'cancelled'");
  expect(read('features/calendar/components/CalendarRecoveryNotice.tsx')).toContain('Thay đổi đã hủy');
  expect(screen).toContain('Chưa có công việc trong ngày này'); expect(screen).toContain('Dữ liệu lịch không gửi cho AI.');
  expect(screen).not.toMatch(/SAMPLE EVENT|Source: temporary|#[a-f0-9]{6}/i);
});
it('keeps native consent outside HTTP retry and uses durable operation ID recovery', () => {
  expect(hook).toContain('const grant = await authorizeCalendar(start.serverClientId, accountEmail)'); expect(hook).not.toContain('signInWithGoogle');
  expect(hook.indexOf('SecureStore.setItemAsync(key')).toBeLessThan(hook.indexOf('token => sendMutation(token, input)'));
  expect(hook).toContain('api.operation(token, input.clientRequestId)'); expect(hook).toContain('i < 40');
});
