import { parseCloudCapabilities, assertCloudPurpose } from '../cloud-capabilities';
import { createCloudJobApi } from '../cloud-job-api';
const row = (available: boolean) => ({ configured: available, workerReady: available, available, reason: available ? 'ready' : 'unsupported' });
const capability = () => ({ version: 1, available: true, intakeAvailable: true, mediaTypes: ['text/plain'],
  purposeSupport: { 'extract-text': row(false), 'calendar-draft': row(true), 'rag-index': row(false) } });
it('requires exact purpose support instead of the generic available flag', async () => {
  const api = { capabilities: async () => parseCloudCapabilities(capability()) };
  await expect(assertCloudPurpose(api, 'extract-text')).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
  await expect(assertCloudPurpose(api, 'calendar-draft')).resolves.toBeUndefined();
});
it.each([
  { version: 1, available: true, mediaTypes: ['text/plain'] },
  { ...capability(), purposeSupport: {} },
  { ...capability(), available: false },
  { ...capability(), purposeSupport: { ...capability().purposeSupport, 'extract-text': { ...row(false), available: true } } },
  { ...capability(), purposeSupport: { ...capability().purposeSupport, 'calendar-draft': { ...row(true), reason: 'worker_unavailable' } } },
])('rejects old or contradictory capability envelope %#', value => {
  expect(() => parseCloudCapabilities(value)).toThrow('JOB_UNAVAILABLE');
});
it('refuses intake disabled or a missing supported media type', async () => {
  for (const changed of [{ intakeAvailable: false }, { mediaTypes: [] }]) {
    await expect(assertCloudPurpose({ capabilities: async () => parseCloudCapabilities({ ...capability(), ...changed }) }, 'calendar-draft')).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
  }
});
it('drops a late capability response after changing the session and never sends a mutation', async () => {
  let current = true;
  const methods: string[] = [];
  const api = createCloudJobApi({ baseUrl: 'https://example.invalid', current: () => current, token: async () => 'synthetic', openInput: async () => null,
    fetch: async (_url, init) => { methods.push(init.method); current = false; return { ok: true, status: 200, json: async () => capability() }; } });
  await expect(api.capabilities()).rejects.toMatchObject({ code: 'JOB_PERMISSION_REQUIRED' });
  expect(methods).toEqual(['GET']);
});
