import { calendarCsv, csvCell } from '../services/calendar-csv';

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

const base = { calendarName: 'Lịch nhóm', generation: 1, startDate: '2026-11-01', endDate: '2026-11-30', partial: true as const, truncated: false };
const event = (title: string, date: string, start = '09:00', allDay = false) => ({
  title, date, endDate: date, start: allDay ? '' : start, end: allDay ? '' : '10:00', allDay,
  timezone: 'Asia/Ho_Chi_Minh', location: '', note: '',
});
const lines = (csv: string) => csv.slice(1).trimEnd().split('\r\n');

describe('calendar CSV cells', () => {
  it.each(['=SUM(A1)', '+1', '-1', '@cmd', '  =1', '﻿=1', '\t1', '\r1', '\n1', '＝1+2', '＋1', '－1', '＠x'])('neutralises formula start %j', (value) => {
    expect(csvCell(value).startsWith(`"'`)).toBe(true);
  });

  it.each(['Họp nhóm', '1+1', 'a=b', 'email@lens.vn', '', 'Note - dash inside'])('keeps ordinary text %j unchanged', (value) => {
    expect(csvCell(value)).toBe(`"${value}"`);
  });

  it('writes missing values as empty cells instead of failing', () => {
    expect(csvCell(null)).toBe('""');
    expect(csvCell(undefined)).toBe('""');
    expect(csvCell(false)).toBe('"false"');
    expect(csvCell(0)).toBe('"0"');
  });

  it('doubles embedded quotes', () => {
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  });
});

describe('calendar CSV rows', () => {
  it('exports only events overlapping the advertised exclusive-end window', () => {
    const items = [event('Before', '2026-12-06'), event('First day', '2026-12-07'),
      event('Last day', '2026-12-13'), event('After', '2026-12-14'),
      { ...event('Ongoing timed', '2026-12-06'), endDate: '2026-12-07', end: '01:00' },
      { ...event('Ends at midnight', '2026-12-06'), endDate: '2026-12-07', end: '00:00' },
      { ...event('Ongoing all day', '2026-12-06', '', true), endDate: '2026-12-08' },
      { ...event('All day ended', '2026-12-06', '', true), endDate: '2026-12-07' }];
    const csv = calendarCsv({ ...base, startDate: '2026-12-07', endDate: '2026-12-14', items });
    expect(lines(csv).slice(1).map(line => line.split(',')[0])).toEqual([
      '"Ongoing all day"', '"Ongoing timed"', '"First day"', '"Last day"',
    ]);
    expect(items).toHaveLength(8);
  });
  it('writes one header row and a trailing CRLF even with no events', () => {
    const csv = calendarCsv({ ...base, items: [] });
    expect(lines(csv)).toHaveLength(1);
    expect(lines(csv)[0].split(',')).toHaveLength(13);
    expect(csv.endsWith('\r\n')).toBe(true);
  });

  it('orders events by day, all-day first, then by start time and title', () => {
    const csv = calendarCsv({ ...base, items: [
      event('Late', '2026-11-03', '15:00'), event('Morning B', '2026-11-02', '08:00'),
      event('Morning A', '2026-11-02', '08:00'), event('Holiday', '2026-11-02', '', true), event('First', '2026-11-01', '23:00'),
    ] });
    expect(lines(csv).slice(1).map(line => line.split(',')[0])).toEqual(['"First"', '"Holiday"', '"Morning A"', '"Morning B"', '"Late"']);
  });

  it('does not reorder the caller’s snapshot', () => {
    const items = [event('B', '2026-11-02'), event('A', '2026-11-01')];
    calendarCsv({ ...base, items });
    expect(items.map(item => item.title)).toEqual(['B', 'A']);
  });

  it('survives null fields from a device calendar row and falls back to the snapshot calendar name', () => {
    const row = { ...event('Device', '2026-11-05'), location: null, note: null, startInstant: null, endInstant: undefined } as unknown as Parameters<typeof calendarCsv>[0]['items'][number];
    const [, line] = lines(calendarCsv({ ...base, items: [row] }));
    expect(line).toBe('"Device","2026-11-05","09:00","2026-11-05","10:00","Asia/Ho_Chi_Minh","false","false","Lịch nhóm","","","",""');
  });
});
