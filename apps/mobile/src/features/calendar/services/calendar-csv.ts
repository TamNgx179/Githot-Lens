import type { CalendarExport } from './calendar-api';

type ExportItem = CalendarExport['items'][number];

/**
 * Spreadsheet apps execute a cell that starts with a formula trigger (OWASP CSV injection), also
 * after leading spaces/BOM and in full-width form, which some IMEs produce. Such cells get a
 * leading apostrophe so they open as text.
 */
const FORMULA_START = /^[\s﻿]*[=+\-@＝＋－＠]|^[\t\r\n]/;

/** One quoted CSV cell. Missing values from native or server data become empty cells, not a crash. */
export function csvCell(value: string | number | boolean | null | undefined): string {
  const text = value === null || value === undefined ? '' : String(value);
  const safe = FORMULA_START.test(text) ? "'" + text : text;
  return '"' + safe.replace(/"/g, '""') + '"';
}

const HEADERS = ['Title', 'Start date', 'Start time', 'End date', 'End time', 'Timezone', 'All day',
  'End date exclusive', 'Calendar', 'Location', 'Notes', 'Start instant', 'End instant'] as const;

/** Chronological order (the server returns its cache in event-ID order); all-day events first on a day. */
function compareItems(a: ExportItem, b: ExportItem): number {
  return (a.date ?? '').localeCompare(b.date ?? '') ||
    Number(b.allDay) - Number(a.allDay) ||
    (a.start ?? '').localeCompare(b.start ?? '') ||
    (a.endDate ?? '').localeCompare(b.endDate ?? '') ||
    (a.end ?? '').localeCompare(b.end ?? '') ||
    (a.title ?? '').localeCompare(b.title ?? '');
}

export function calendarCsv(snapshot: CalendarExport): string {
  // Native/provider reads may contain timezone boundary padding. The exported scope
  // has an exclusive end date; retain overlapping events, not unrelated padded rows.
  const rows = snapshot.items.filter(item => item.date < snapshot.endDate &&
    (item.date >= snapshot.startDate || item.endDate > snapshot.startDate ||
      item.endDate === snapshot.startDate && !item.allDay && item.end > '00:00'))
    .sort(compareItems).map(item => [
    item.title, item.date, item.start, item.endDate, item.end, item.timezone, item.allDay,
    // All-day end dates follow the exclusive convention, so the two flags always match.
    item.allDay, item.calendarName ?? snapshot.calendarName, item.location, item.note, item.startInstant, item.endInstant,
  ]);
  return '﻿' + [HEADERS, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}
