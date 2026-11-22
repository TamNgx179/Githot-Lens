import { CHAT_LIMITS, ChatRequestGate, validateConsent, validatePrompt, validateRagSelection } from '../services/chat-policy';
import type { ChatConsent, ChatRagSelection, ChatSession } from '../types/chat.types';

const now = 1000;
const session: ChatSession = { ownerId: 'owner-a', isCurrent: () => true };
const rag: ChatRagSelection = { documentId: 'document-a', version: 3 };
const consent: ChatConsent = {
  id: 'consent-a',
  ownerId: session.ownerId,
  conversationId: 'conversation-a',
  requestId: 'request-a',
  prompt: 'Compare the two dates.',
  expiresAt: now + 1,
  rag,
};

function checkConsent(input: ChatConsent) {
  validateConsent(input, session, consent.conversationId, consent.requestId, consent.prompt, now, rag);
}

describe('consent binds one exact request', () => {
  it('accepts an exact document snapshot while it is still valid', () => {
    expect(() => checkConsent({ ...consent, rag: { ...rag } })).not.toThrow();
  });

  it.each<[string, Partial<ChatConsent>]>([
    ['missing consent ID', { id: '' }],
    ['another owner', { ownerId: 'owner-b' }],
    ['another conversation', { conversationId: 'conversation-b' }],
    ['another send attempt', { requestId: 'request-b' }],
    ['changed prompt whitespace', { prompt: consent.prompt + ' ' }],
    ['expired one millisecond ago', { expiresAt: now - 1 }],
    ['expires at the current time', { expiresAt: now }],
    ['nonfinite expiration', { expiresAt: Infinity }],
    ['unknown expiration', { expiresAt: NaN }],
    ['different document', { rag: { ...rag, documentId: 'document-b' } }],
    ['different version', { rag: { ...rag, version: 2 } }],
    ['no document disclosure', { rag: undefined }],
  ])('rejects %s', (_scenario, change) => {
    expect(() => checkConsent({ ...consent, ...change })).toThrow('CONSENT_REQUIRED');
  });

  it('does not permit document consent to authorize plain chat', () => {
    const check = (input: ChatConsent) =>
      validateConsent(input, session, consent.conversationId, consent.requestId, consent.prompt, now);
    expect(() => check(consent)).toThrow('CONSENT_REQUIRED');
    expect(() => check({ ...consent, rag: undefined })).not.toThrow();
  });
});

describe('document references accepted by chat', () => {
  it.each([
    undefined,
    { documentId: 'a_-12456', version: 1 },
    { documentId: 'z'.repeat(80), version: Number.MAX_SAFE_INTEGER },
  ])('accepts %j', selection => {
    expect(() => validateRagSelection(selection)).not.toThrow();
  });

  it.each<[string, ChatRagSelection]>([
    ['short ID', { ...rag, documentId: 'abcdefg' }],
    ['long ID', { ...rag, documentId: 'a'.repeat(81) }],
    ['path separator', { ...rag, documentId: 'file/name' }],
    ['space', { ...rag, documentId: 'file name' }],
    ['line break', { ...rag, documentId: 'file\nname' }],
    ['zero version', { ...rag, version: 0 }],
    ['negative version', { ...rag, version: -1 }],
    ['fractional version', { ...rag, version: 1.5 }],
    ['unsafe version', { ...rag, version: Number.MAX_SAFE_INTEGER + 1 }],
    ['unknown version', { ...rag, version: NaN }],
  ])('rejects %s', (_scenario, selection) => {
    expect(() => validateRagSelection(selection)).toThrow('INVALID_RAG_SELECTION');
  });
});

describe('chat prompt text and length', () => {
  it.each(['', '   ', '\n\t', '\u00a0'])('rejects a blank prompt %j', prompt => {
    expect(() => validatePrompt(prompt)).toThrow('EMPTY_PROMPT');
  });

  it('accepts multiline Unicode and rejects embedded NUL', () => {
    expect(() => validatePrompt('Ti\u1ebfng Vi\u1ec7t\n\ud83d\ude80')).not.toThrow();
    expect(() => validatePrompt('hello\0world')).toThrow('INVALID_PROMPT');
  });

  it('allows the exact ASCII character limit', () => {
    const prompt = 'a'.repeat(CHAT_LIMITS.promptChars);
    expect(() => validatePrompt(prompt)).not.toThrow();
    expect(() => validatePrompt(prompt + 'a')).toThrow('PROMPT_TOO_LONG');
  });

  it('counts supplementary Unicode characters by their UTF-16 length', () => {
    const prompt = '\ud83d\ude80'.repeat(CHAT_LIMITS.promptChars / 2);
    expect(() => validatePrompt(prompt)).not.toThrow();
    expect(() => validatePrompt(prompt + '\ud83d\ude80')).toThrow('PROMPT_TOO_LONG');
  });
});

describe('chat request gate', () => {
  it('allows a new operation after the active operation releases its slot', () => {
    const gate = new ChatRequestGate();
    const release = gate.acquire();

    expect(() => gate.acquire()).toThrow('CHAT_BUSY');
    release();

    const releaseNext = gate.acquire();
    expect(() => gate.acquire()).toThrow('CHAT_BUSY');
    releaseNext();
  });

  it('cannot release a newer slot with a stale cleanup callback', () => {
    const gate = new ChatRequestGate();
    const releaseFirst = gate.acquire();
    releaseFirst();
    const releaseSecond = gate.acquire();

    releaseFirst();
    expect(() => gate.acquire()).toThrow('CHAT_BUSY');
    releaseSecond();

    expect(() => gate.acquire()()).not.toThrow();
  });

  it('keeps independent installation gates isolated', () => {
    const first = new ChatRequestGate();
    const second = new ChatRequestGate();
    const releaseFirst = first.acquire();
    const releaseSecond = second.acquire();

    releaseSecond();
    expect(() => first.acquire()).toThrow('CHAT_BUSY');
    expect(() => second.acquire()()).not.toThrow();
    releaseFirst();
  });
});
