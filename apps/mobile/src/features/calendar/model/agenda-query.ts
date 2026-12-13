import type { CalendarItem } from '../services/calendar-api';
import { shiftDate } from './calendar-model';

export function searchTitle(value: string) {
  return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/đ/g, 'd').trim().replace(/\s+/g, ' ');
}
export function eventBounds(event: CalendarItem) {
  const start = `${event.date}T${event.allDay ? '00:00' : event.start}`;
  const end = `${event.endDate || (event.allDay ? shiftDate(event.date, 1) : event.date)}T${event.allDay ? '00:00' : event.end}`;
  return { start, end };
}
export function intersectsDates(event: CalendarItem, startDate: string, endDate: string) {
  const bounds = eventBounds(event);
  return bounds.end > bounds.start && bounds.start < `${endDate}T00:00` && bounds.end > `${startDate}T00:00`;
}
export function queryAgenda(events: CalendarItem[], selected: string, text: string) {
  const query = searchTitle(text), endDate = shiftDate(selected, 1);
  return events.filter(event => intersectsDates(event, selected, endDate) && (!query || searchTitle(event.title).includes(query)))
    .sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}
