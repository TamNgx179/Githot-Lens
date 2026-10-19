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
- HTTP/SSE transport for `POST /v1/chat/stream` (envelope v1): strict requestId/sequence/type checks, server refusals mapped to `ChatError` codes with retry hints, no automatic retry. Production uses `createExpoChatTransport` (`expo/fetch` streams bodies; RN global fetch does not).
- RAG turns: a question can be bound to one document version (`queue(id, prompt, rag)`); consent must name exactly that version. Sources arrive once before text; citations are kept only if they belong to the retrieved sources; "insufficient sources" is a complete turn without guessing.
- Tool proposals are persisted only with a complete answer and handed to the owning feature via `onReviewToolProposal`; chat never executes them. Document answers cannot carry tool calls.
- Offline queue: `approve()` stores explicit consent for a queued turn; `ChatQueueRunner` sends approved, unexpired turns one at a time when foreground + online, records failures once and never retries.

## Wiring handoff

Root integration is now provided by `src/app/FeatureRuntimeProvider.tsx`, `local-feature-runtime.ts` and `IntegratedFeatureScreens.tsx`: shared SQLite, owner/session epoch, one request gate, `expo/fetch`, foreground runner and exact-prompt consent. The checklist below remains the feature contract. See `docs/week2-integration.md` for observed verification and unavailable provider/cloud capabilities; root wiring is not live-provider acceptance.

1. Register `CHAT_SCHEMA_V1` in the shared database migration registry. This is a new, unapplied schema; no existing user database has been migrated by this feature.
2. Pass the shared SQLite connection into `ChatSqliteStore`.
3. Capture the current authenticated owner and session generation in `ChatSession`. `isCurrent()` must become false immediately on logout, owner switch, account deletion or consent/session invalidation.
4. Create one `ChatRequestGate` for the whole installation, shared by every `ChatService`.
5. Inject an authenticated `ChatTransport` that checks backend eligibility/quotas and exposes normalized `delta`/`complete` events. No production HTTP framing is invented here.
6. Mount `ChatScreen` with the service and a disclosure/consent callback. A missing callback disables AI sending while local queuing remains available.
7. On account deletion, invalidate the session, cancel the active service and await `deleteAll(ownerId)` on the store before claiming local cleanup is complete.
8. Run `recover()` once after restoring a valid session. Do not run recovery while a foreground send is active.
9. Create one `ChatQueueRunner` per session; call `run()` when the app becomes active or reachability returns, and `stop()` on logout/owner switch.
10. Pass `ragSelection` only after `RagIndexService.canAsk(documentId, version)` is true; wire `onOpenCitation` to Documents and `onReviewToolProposal` to the owning feature's exported action.
11. `requestConsent` must return `disclosureVersion` and `dataClass` (`demo` only for synthetic/public fixtures). Missing `dataClass` is sent as `private`, which the server refuses for providers outside `CHAT_PRIVATE_DATA_PROVIDERS`.

Only the current prompt is passed to the transport. Sending conversation history requires a separately agreed consent/context contract; private history must not enter Gemini Free by default.

## Limits and pending work

The local storage has explicit capacity errors rather than silent truncation: 100 conversations, 100 turns/conversation, 2,000,000 JSON characters/conversation and 100,000 answer characters/turn. Prompt limits follow the spec: 12,000 characters and 2 MiB. These local capacity ceilings do not replace server per-user quotas.

Pending: binding Phát's retriever and tool definitions in the backend, `POST /v1/chat/continue` tool continuations, report integration owned by Phát, clipboard adapter, durable unsaved composer drafts and full native UI/device acceptance (stream behaviour of `expo/fetch` on real Android networks is untested). Current queued turns are durable; unsubmitted composer text is screen state only. Nothing retries a possibly sent request automatically.

## Verification

Use the existing mobile suite:

```sh
npm run mobile:check
```

Tests exercise real in-memory SQLite through Node's SQLite engine, mocked transport events and fake clocks. They do not establish Expo/Android layout, native storage compatibility, real provider behavior or release readiness.

STORE-RULES: reviewed. Relevant requirements: BR-06/08/09/25, UI-01–04, SEC-02 and DATA-01. No acceptance or release gate has been marked complete.
