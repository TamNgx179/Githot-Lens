import { loadPublicAccountLinks, publicHttpsUrl } from '../services/public-account-links';
afterEach(() => jest.restoreAllMocks());
it('accepts fixed HTTPS links and missing configuration without a fallback', async () => {
  expect(publicHttpsUrl(null)).toBeNull();
  expect(publicHttpsUrl('https://lens.example/privacy')).toBe('https://lens.example/privacy');
  expect(await loadPublicAccountLinks()).toEqual({ privacyUrl: null, deletionUrl: null });
});
it.each(['http://lens.example', 'javascript:alert(1)', 'https://user:pass@lens.example', 'https://lens.example/?token=x', 'https://lens.example/#x', {}, 'not a url'])(
  'rejects untrusted public link shape %p', value => { expect(() => publicHttpsUrl(value)).toThrow(); });
it('requests public links without account credentials and rejects malformed response bodies', async () => {
  const fetcher = jest.spyOn(globalThis, 'fetch').mockResolvedValue({
    ok: true, json: async () => ({ privacyUrl: 'https://lens.example/privacy', deletionUrl: null }),
  } as Response);
  await expect(loadPublicAccountLinks('https://api.example')).resolves.toEqual({ privacyUrl: 'https://lens.example/privacy', deletionUrl: null });
  expect(fetcher).toHaveBeenCalledWith('https://api.example/v1/auth/account-links', expect.objectContaining({ credentials: 'omit', method: 'GET' }));
  expect(fetcher.mock.calls[0][1]?.headers).not.toHaveProperty('Authorization');
  fetcher.mockResolvedValueOnce({ ok: true, json: async () => ({}) } as Response);
  await expect(loadPublicAccountLinks('https://api.example')).rejects.toThrow('PUBLIC_LINK_INVALID');
  fetcher.mockResolvedValueOnce({ ok: false, status: 404, json: async () => ({}) } as Response);
  await expect(loadPublicAccountLinks('https://api.example')).rejects.toThrow('PUBLIC_LINKS_UNAVAILABLE');
});
