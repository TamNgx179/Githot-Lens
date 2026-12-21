import { HttpException, HttpStatus } from '@nestjs/common';
import { CHAT_LIMITS } from './chat.contract.js';

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How an admitted attempt ended; decides whether the same requestId may be tried again. */
export type AttemptOutcome = 'completed' | 'failed_before_data' | 'failed_after_data';

/**
 * Settles one admitted attempt (idempotent). `retriesLeft` is how many more times this requestId
 * would be admitted if this attempt fails before data, so an error frame never advertises a retry
 * that admit() will refuse with RETRY_LIMIT.
 */
export type AttemptRelease = ((outcome: AttemptOutcome) => void) & { readonly retriesLeft: number };

interface RequestRecord {
  ownerId: string;
  fingerprint?: string;
  attempts: number;
  state: 'active' | 'retryable' | 'closed';
  expiresAt: number;
}

interface OwnerWindow {
  active: number;
  admissions: number[];
}

export class ChatAdmissionError extends HttpException {
  constructor(status: HttpStatus, readonly code: string, retryAfterMs?: number) {
    super({ code, ...(retryAfterMs !== undefined ? { retryAfterMs } : {}) }, status);
  }
}

/**
 * Per-owner chat admission (spec §2 Chat, BR-08): one concurrent request, 10/minute, 50 in a
 * rolling 24 h, and request-ID replay protection. A requestId is reusable only after an attempt
 * failed before any data reached the client, at most twice; once any delta was produced or the
 * answer completed, the same ID is refused so a partial answer is never silently regenerated.
 *
 * In-memory per API process. Correct for the single-API MVP; must move to Redis (fail closed)
 * before running more than one API instance.
 */
export class ChatAdmission {
  private readonly owners = new Map<string, OwnerWindow>();
  private readonly requests = new Map<string, RequestRecord>();

  constructor(private readonly now: () => number = Date.now) {}

  admit(ownerId: string, requestId: string, fingerprint?: string): AttemptRelease {
    const now = this.now();
    this.prune(now);
    const key = `${ownerId}\u0000${requestId}`;
    const record = this.requests.get(key);
    if (record) {
      if (record.state === 'active') throw new ChatAdmissionError(HttpStatus.CONFLICT, 'REQUEST_IN_PROGRESS');
      if (record.state === 'closed') throw new ChatAdmissionError(HttpStatus.CONFLICT, 'REQUEST_REPLAYED');
      if (record.fingerprint !== fingerprint) throw new ChatAdmissionError(HttpStatus.CONFLICT, 'REQUEST_CHANGED');
      if (record.attempts > CHAT_LIMITS.retriesBeforeData) throw new ChatAdmissionError(HttpStatus.CONFLICT, 'RETRY_LIMIT');
    }
    const window = this.owners.get(ownerId) ?? { active: 0, admissions: [] };
    if (window.active >= CHAT_LIMITS.concurrentPerOwner) throw new ChatAdmissionError(HttpStatus.TOO_MANY_REQUESTS, 'CHAT_BUSY');
    const lastMinute = window.admissions.filter((at) => at > now - MINUTE_MS);
    if (lastMinute.length >= CHAT_LIMITS.perMinute) {
      throw new ChatAdmissionError(HttpStatus.TOO_MANY_REQUESTS, 'CHAT_RATE_LIMITED', lastMinute[0] + MINUTE_MS - now);
    }
    if (window.admissions.length >= CHAT_LIMITS.perDay) {
      throw new ChatAdmissionError(HttpStatus.TOO_MANY_REQUESTS, 'CHAT_DAILY_LIMIT', window.admissions[0] + DAY_MS - now);
    }
    window.active += 1;
    window.admissions.push(now);
    this.owners.set(ownerId, window);
    const next: RequestRecord = {
      ownerId, fingerprint, attempts: (record?.attempts ?? 0) + 1, state: 'active',
      expiresAt: now + CHAT_LIMITS.replayWindowMs,
    };
    this.requests.set(key, next);
    let released = false;
    const release = (outcome: AttemptOutcome) => {
      if (released) return;
      released = true;
      window.active = Math.max(0, window.active - 1);
      // A retryable record past the attempt budget is refused at admit() with RETRY_LIMIT.
      next.state = outcome === 'failed_before_data' ? 'retryable' : 'closed';
    };
    // Mirrors the RETRY_LIMIT check above: attempts 1..retriesBeforeData+1 are admitted.
    return Object.assign(release, { retriesLeft: Math.max(0, CHAT_LIMITS.retriesBeforeData + 1 - next.attempts) });
  }

  /** Account deletion/logout-all: forget windows and replay records of one owner. */
  forget(ownerId: string): void {
    const window = this.owners.get(ownerId);
    // An in-flight stream keeps its concurrency slot until it releases; only history is dropped,
    // otherwise a new admit would run beside it with a fresh active=0 window.
    if (window?.active) window.admissions = [];
    else this.owners.delete(ownerId);
    for (const [key, record] of this.requests) {
      if (record.ownerId === ownerId && record.state !== 'active') this.requests.delete(key);
    }
  }

  private prune(now: number): void {
    for (const [key, record] of this.requests) {
      if (record.state !== 'active' && record.expiresAt <= now) this.requests.delete(key);
    }
    for (const [ownerId, window] of this.owners) {
      window.admissions = window.admissions.filter((at) => at > now - DAY_MS);
      if (!window.active && !window.admissions.length) this.owners.delete(ownerId);
    }
  }
}
