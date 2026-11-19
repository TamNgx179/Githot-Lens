import { createHttpClient } from '../../../shared/api/http-client';
export type PublicAccountLinks = { privacyUrl: string | null; deletionUrl: string | null };
export function publicHttpsUrl(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || value.length > 2048) throw new Error('PUBLIC_LINK_INVALID');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) throw new Error('PUBLIC_LINK_INVALID');
  return url.toString();
}
export async function loadPublicAccountLinks(baseUrl?: string): Promise<PublicAccountLinks> {
  if (!baseUrl) return { privacyUrl: null, deletionUrl: null };
  const request = createHttpClient(baseUrl, () => new Error('PUBLIC_LINKS_UNAVAILABLE'), 'PUBLIC_LINKS_UNAVAILABLE');
  const raw = await request<PublicAccountLinks>('auth/account-links', 'GET');
  if (!raw || typeof raw !== 'object' || !('privacyUrl' in raw) || !('deletionUrl' in raw)) throw new Error('PUBLIC_LINK_INVALID');
  return { privacyUrl: publicHttpsUrl(raw.privacyUrl), deletionUrl: publicHttpsUrl(raw.deletionUrl) };
}
