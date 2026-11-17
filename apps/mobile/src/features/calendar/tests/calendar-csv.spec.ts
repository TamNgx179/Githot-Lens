import { calendarCsv } from '../services/calendar-csv';

it('writes UTF-8 spreadsheet rows and protects spreadsheet cells from formula execution', () => {
  const data = calendarCsv({
    calendarName: 'Lịch nhóm', generation: 1, startDate: '2026-11-01', endDate: '2026-11-30', partial: true, truncated: false,
    items: [{ title: '=1+2', date: '2026-11-16', endDate: '2026-11-17', start: '', end: '', allDay: true,
      timezone: 'Asia/Bangkok', calendarName: 'Lịch cá nhân', location: 'Phòng "A", tầng 2', note: 'Dòng một\nDòng hai' }],
  });
  expect(data.charCodeAt(0)).toBe(0xfeff);
  expect(data).toContain(`"'=1+2"`);
  expect(data).toContain('"Phòng ""A"", tầng 2"');
  expect(data).toContain('"Dòng một\nDòng hai"');
  expect(data).toContain('"true","true","Lịch cá nhân"');
});
