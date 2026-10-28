import { projectDraftZone } from '../model/draft-timezone';
import { validateDraft } from '../model/calendar-model';
it('edits a Monday source series displayed on Sunday without changing its weekly rule', () => {
  const source = { title: 'Monday meeting', date: '2026-10-26', endDate: '2026-10-26', start: '07:00', end: '08:00', recurrence: { frequency: 'weekly' as const, interval: 1, weekdays: [1] } };
  const displayed = projectDraftZone(source, 'Asia/Ho_Chi_Minh', 'America/New_York');
  expect(displayed).toMatchObject({ date: '2026-10-25', start: '20:00' });
  const submitted = projectDraftZone({ ...displayed, title: 'Edited' }, 'America/New_York', 'Asia/Ho_Chi_Minh');
  expect(submitted).toEqual({ ...source, title: 'Edited' }); expect(validateDraft(submitted)).toEqual({});
});
it('retains monthly selectors, UNTIL and all-day dates instead of translating rules to display weekdays', () => {
  const source = { title: 'Month', date: '2026-10-01', endDate: '2026-10-01', start: '07:00', end: '08:00', recurrence: { frequency: 'monthly' as const, interval: 1, monthDay: 1, until: '2026-12-01' } };
  const shown = projectDraftZone(source, 'Asia/Ho_Chi_Minh', 'America/New_York');
  expect(shown.date).toBe('2026-09-30');
  expect(projectDraftZone(shown, 'America/New_York', 'Asia/Ho_Chi_Minh')).toEqual(source);
  const allDay = { ...source, allDay: true };
  expect(projectDraftZone(allDay, 'Asia/Ho_Chi_Minh', 'America/New_York')).toEqual(allDay);
});
