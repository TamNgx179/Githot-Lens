import { DocumentJobError, type DocumentPurpose } from './contracts';
export const CLOUD_PURPOSES = ['extract-text', 'calendar-draft', 'rag-index'] as const;
export type PurposeAvailability = { configured: boolean; workerReady: boolean; available: boolean;
  reason: 'unsupported' | 'disabled' | 'worker_unavailable' | 'ready' };
export type CloudCapabilities = { available: boolean; intakeAvailable: boolean; mediaTypes: string[];
  purposeSupport: Record<DocumentPurpose, PurposeAvailability> };

/** Old/malformed envelopes cannot authorize new uploads. Job reads use a different contract. */
export function parseCloudCapabilities(value: any): CloudCapabilities {
  if (value?.version !== 1 || typeof value.available !== 'boolean' || typeof value.intakeAvailable !== 'boolean' ||
    !Array.isArray(value.mediaTypes) || value.mediaTypes.length > 8 || value.mediaTypes.some((item: unknown) => typeof item !== 'string') ||
    !value.purposeSupport) throw new DocumentJobError('JOB_UNAVAILABLE');
  const purposeSupport = {} as CloudCapabilities['purposeSupport'];
  for (const purpose of CLOUD_PURPOSES) {
    const row = value.purposeSupport[purpose];
    if (!row || !['configured', 'workerReady', 'available'].every(key => typeof row[key] === 'boolean') ||
      !['unsupported', 'disabled', 'worker_unavailable', 'ready'].includes(row.reason) ||
      row.available !== (row.configured && row.workerReady && row.reason === 'ready') ||
      row.reason === 'ready' && !row.available || row.reason === 'unsupported' && row.configured ||
      row.reason === 'worker_unavailable' && (!row.configured || row.workerReady) ||
      row.reason === 'disabled' && !row.configured) throw new DocumentJobError('JOB_UNAVAILABLE');
    purposeSupport[purpose] = { configured: row.configured, workerReady: row.workerReady, available: row.available, reason: row.reason };
  }
  if (value.available !== CLOUD_PURPOSES.some(purpose => purposeSupport[purpose].available)) throw new DocumentJobError('JOB_UNAVAILABLE');
  return { available: value.available, intakeAvailable: value.intakeAvailable, mediaTypes: [...value.mediaTypes], purposeSupport };
}
export async function assertCloudPurpose(api: { capabilities(): Promise<CloudCapabilities> }, purpose: DocumentPurpose) {
  const capability = await api.capabilities();
  if (!capability.intakeAvailable || !capability.mediaTypes.includes('text/plain') || !capability.purposeSupport[purpose].available)
    throw new DocumentJobError('JOB_UNAVAILABLE');
}
