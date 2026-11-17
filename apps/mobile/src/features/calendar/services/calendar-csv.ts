import type { CalendarExport } from './calendar-api';

const cell = (value: string) => {
  const safe = /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(value) ? "'" + value : value;
  return '"' + safe.replace(/"/g, '""') + '"';
};

export function calendarCsv(snapshot: CalendarExport) {
  const headers = ['Title', 'Start date', 'Start time', 'End date', 'End time', 'Timezone', 'All day',
    'End date exclusive', 'Calendar', 'Location', 'Notes', 'Start instant', 'End instant'];
  const rows = snapshot.items.map(item => [
    item.title, item.date, item.start, item.endDate, item.end, item.timezone, String(item.allDay),
    String(item.allDay), item.calendarName ?? snapshot.calendarName, item.location, item.note, item.startInstant ?? '', item.endInstant ?? '',
  ]);
  return '\uFEFF' + [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
