# Chat local — Thanh

This feature exports an integration-ready screen, local SQLite storage and a foreground streaming coordinator. Navigation, session/transport wiring and shared database registration remain with Tâm. No root files, AI adapters or worker implementation are changed.

## Implemented

- Create conversations and persist exact prompts/request IDs before any send.
- Keep queued turns local until an explicit send with exact-content consent.
- Use one injected installation-wide gate to reject concurrent sends.
- Persist response deltas and preserve partial answers after errors/cancellation.
- Enforce first-response/idle/total deadlines of 30/20/90 seconds.
- Abort pending stream reads even if an injected transport ignores its signal.
- Validate current session and consent before sending and while receiving.
- Use owner-scoped SQL and revision-conditional updates to prevent stale writes.
- Recover previously streaming turns as interrupted without replaying them.
- List conversation summaries; read full content only for the selected conversation.
- Render answers as selectable plain text; no HTML, executable Markdown or remote images.

## Wiring handoff

1. Register `CHAT_SCHEMA_V1` in the shared database migration registry. This is a new, unapplied schema; no existing user database has been migrated by this feature.
2. Pass the shared SQLite connection into `ChatSqliteStore`.
3. Capture the current authenticated owner and session generation in `ChatSession`. `isCurrent()` must become false immediately on logout, owner switch, account deletion or consent/session invalidation.
4. Create one `ChatRequestGate` for the whole installation, shared by every `ChatService`.
5. Inject an authenticated `ChatTransport` that checks backend eligibility/quotas and exposes normalized `delta`/`complete` events. No production HTTP framing is invented here.
6. Mount `ChatScreen` with the service and a disclosure/consent callback. A missing callback disables AI sending while local queuing remains available.
7. On account deletion, invalidate the session, cancel the active service and await `deleteAll(ownerId)` on the store before claiming local cleanup is complete.
8. Run `recover()` once after restoring a valid session. Do not run recovery while a foreground send is active.

Only the current prompt is passed to the transport. Sending conversation history requires a separately agreed consent/context contract; private history must not enter Gemini Free by default.

## Limits and pending work

The local storage has explicit capacity errors rather than silent truncation: 100 conversations, 100 turns/conversation, 2,000,000 JSON characters/conversation and 100,000 answer characters/turn. Prompt limits follow the spec: 12,000 characters and 2 MiB. These local capacity ceilings do not replace server per-user quotas.

Pending: root/navigation integration, real authenticated chat endpoint/stream framing, backend consent and provider eligibility checks, tool-call continuations, RAG context orchestration, report integration owned by Phát, clipboard adapter, durable unsaved composer drafts and native UI/device acceptance. Current queued turns are durable; unsubmitted composer text is screen state only. There is no automatic queue runner or retry of a possibly sent request.

## Verification

Use the existing mobile suite:

```sh
npm run mobile:check
```

Tests exercise real in-memory SQLite through Node's SQLite engine, mocked transport events and fake clocks. They do not establish Expo/Android layout, native storage compatibility, real provider behavior or release readiness.

STORE-RULES: reviewed. Relevant requirements: BR-06/08/09/25, UI-01–04, SEC-02 and DATA-01. No acceptance or release gate has been marked complete.
