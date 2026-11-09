export const CLOUD_PURPOSES = ['extract-text', 'calendar-draft', 'rag-index'] as const;
export type CloudPurpose = typeof CLOUD_PURPOSES[number];
export const purposeKind = (purpose: CloudPurpose) => purpose === 'rag-index' ? 'rag.index' : 'document.process';

/** Health is an owner-bound, short-lived hint; it never guarantees provider success. */
export function workerPurposes(owner: string | null, raw: string | null, now = Date.now()): readonly CloudPurpose[] {
  try {
    const value = raw && raw.length <= 4096 ? JSON.parse(raw) : null;
    if (!owner || value?.owner !== owner || value.running !== true || !Number.isFinite(value.at) ||
      value.at < now - 30_000 || value.at > now + 5_000 || !Number.isFinite(value.maintenanceAgeMs) ||
      value.maintenanceAgeMs < 0 || value.maintenanceAgeMs >= 120_000 || !Array.isArray(value.purposes) ||
      value.purposes.length > CLOUD_PURPOSES.length || new Set(value.purposes).size !== value.purposes.length ||
      value.purposes.some((purpose: unknown) => !CLOUD_PURPOSES.includes(purpose as CloudPurpose))) return [];
    return value.purposes;
  } catch { return []; }
}
