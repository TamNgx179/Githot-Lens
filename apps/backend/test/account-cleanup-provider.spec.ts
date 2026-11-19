import { jest, it, expect, afterEach } from '@jest/globals';
import { GoogleCalendarTransport } from '../src/features/calendar/google-calendar.transport.js';
import { CalendarConfig } from '../src/features/calendar/calendar.config.js';
import type { CalendarQuota } from '../src/features/calendar/calendar.quota.js';
const transport = () => new GoogleCalendarTransport(new CalendarConfig(), {} as CalendarQuota);
afterEach(() => jest.restoreAllMocks());
it('revokes through the dedicated HTTPS endpoint and form body, without a token in the URL', async () => {
  const send = jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(null, { status: 200 }));
  await transport().revoke('synthetic-revocation-token');
  expect(send).toHaveBeenCalledWith('https://oauth2.googleapis.com/revoke', expect.objectContaining({ method: 'POST' }));
  const input = send.mock.calls[0][1]!;
  expect(String(input.body)).toBe('token=synthetic-revocation-token');
  expect(input.headers).toEqual({ 'Content-Type': 'application/x-www-form-urlencoded' });
});
it('does not report an invalid token response as confirmed project-wide revocation', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response(JSON.stringify({ error: 'invalid_token' }), { status: 400 }));
  await expect(transport().revoke('synthetic')).rejects.toMatchObject({ code: 'PROVIDER_REVOKE_UNCONFIRMED' });
});
it('retains a provider Retry-After floor on revocation rate limiting', async () => {
  jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('{}', { status: 429, headers: { 'Retry-After': '300' } }));
  await expect(transport().revoke('synthetic')).rejects.toMatchObject({ code: 'RATE_LIMITED', retryAfterMs: 300000 });
});
it('maps network failure to a safe retryable code without leaking transport details', async () => {
  jest.spyOn(globalThis, 'fetch').mockRejectedValueOnce(new Error('synthetic private network detail'));
  await expect(transport().revoke('synthetic')).rejects.toMatchObject({ message: 'PROVIDER_TEMPORARY', code: 'PROVIDER_TEMPORARY' });
});
