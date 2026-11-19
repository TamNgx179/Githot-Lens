import type { CleanupChannel, CleanupGrant, CleanupProvider } from './account-cleanup.service.js';
import { CalendarConfig } from '../calendar/calendar.config.js';
import { CalendarFailure } from '../calendar/calendar.policy.js';
import { GoogleCalendarTransport } from '../calendar/google-calendar.transport.js';

/** Used only after confirmed Lens account deletion, never ordinary Calendar disconnect. */
export class CalendarAccountCleanupProvider implements CleanupProvider {
  constructor(private readonly config: CalendarConfig, private readonly google: GoogleCalendarTransport) {}
  async stop(grant: CleanupGrant, channel: CleanupChannel, check: () => Promise<void>) {
    const credentials = this.config.decrypt(grant.credentials);
    await check();
    try {
      await this.google.call(grant.quotaIdentity, credentials.accessToken, 'channels/stop', 'POST', { id: channel.id, resourceId: channel.resourceId });
    } catch (error) {
      if (error instanceof CalendarFailure && error.code === 'EVENT_GONE') return;
      if (!(error instanceof CalendarFailure) || error.code !== 'RECONNECT_REQUIRED') throw error;
      await check();
      const token = await this.google.token(grant.quotaIdentity, { refresh_token: credentials.refreshToken, grant_type: 'refresh_token' });
      await check();
      try { await this.google.call(grant.quotaIdentity, token.access_token, 'channels/stop', 'POST', { id: channel.id, resourceId: channel.resourceId }); }
      catch (retry) { if (!(retry instanceof CalendarFailure) || retry.code !== 'EVENT_GONE') throw retry; }
    }
  }
  async revoke(grant: CleanupGrant, check: () => Promise<void>) {
    const credentials = this.config.decrypt(grant.credentials);
    await check();
    await this.google.revoke(credentials.refreshToken || credentials.accessToken);
    await check();
  }
}
