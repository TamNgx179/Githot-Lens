/**
 * Boolean kill switches for new paid/online work (BR-22). A flag can only take away what the
 * deployment already enabled through env/provider config; it can never enable an unconfigured
 * feature or bypass auth/owner/consent/TTL/user confirmation. Cleanup, status, delete and local
 * work never read these flags.
 */
export const FLAG_KEYS = ['chat', 'ragAnswer', 'ragIndex', 'calendarDraft', 'cloudJobs', 'jobReadyPush'] as const;
export type FlagKey = (typeof FLAG_KEYS)[number];

export const FLAG_CATALOG: Record<FlagKey, { label: string; description: string }> = {
  chat: { label: 'AI chat', description: 'New POST /v1/chat/stream requests. In-flight streams finish.' },
  ragAnswer: { label: 'Document Q&A', description: 'Retrieval for document questions. Off returns RAG_UNAVAILABLE, never ordinary chat.' },
  ragIndex: { label: 'Document indexing', description: 'New cloud jobs with purpose rag-index.' },
  calendarDraft: { label: 'Calendar drafts from documents', description: 'New cloud jobs with purpose calendar-draft.' },
  cloudJobs: { label: 'Cloud jobs (all)', description: 'Creating and submitting any new cloud job. Status, result, cancel and delete stay available.' },
  jobReadyPush: { label: 'Push notifications', description: 'FCM notifications for finished cloud jobs and new Zalo drafts. Off marks them skipped; no later blast.' },
};

/** Cloud job purposes that need their own flag in addition to `cloudJobs`. */
export const PURPOSE_FLAGS: Readonly<Record<string, FlagKey>> = { 'calendar-draft': 'calendarDraft', 'rag-index': 'ragIndex' };

export const isFlagKey = (value: unknown): value is FlagKey => typeof value === 'string' && (FLAG_KEYS as readonly string[]).includes(value);
