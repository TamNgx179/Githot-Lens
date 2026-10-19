import { createCalendarApi } from './calendar-api';
export const calendarApi = createCalendarApi(process.env.EXPO_PUBLIC_API_URL || 'http://127.0.0.1:3000');
