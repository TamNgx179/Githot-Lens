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
- Copy replies as plain text through an injected `copyText` adapter, with success only after it resolves and a visible error on failure.
- Delete the selected local conversation after explicit confirmation; a confirmation from an old screen/session cannot delete a newly selected conversation.
- HTTP/SSE transport for `POST /v1/chat/stream` (envelope v1): strict requestId/sequence/type checks, server refusals mapped to `ChatError` codes with retry hints, no automatic retry. Production uses `createExpoChatTransport` (`expo/fetch` streams bodies; RN global fetch does not).
- RAG turns: a question can be bound to one document version (`queue(id, prompt, rag)`); consent must name exactly that version. Sources arrive once before text; citations are kept only if they belong to the retrieved sources; "insufficient sources" is a complete turn without guessing.
- Tool proposals are persisted only with a complete answer and handed to the owning feature via `onReviewToolProposal`; chat never executes them. Document answers cannot carry tool calls.
- Calendar handoff: `createToolProposalReviewer({ calendar, createRequestId })` turns a `propose_calendar_draft` proposal into Calendar draft request v2 (title/date/start/end/allDay/endDate only; a missing end defaults to +1 hour, clamped to 23:59) and calls Tâm's `CalendarAction.openDraft`, which only opens review. Invalid drafts, session changes, unavailable review and unknown tools surface as visible errors in ChatScreen.
- Offline queue: `approve()` stores explicit consent for a queued turn; `ChatQueueRunner` sends approved, unexpired turns one at a time when foreground + online, records failures once and never retries.
- `ChatDocumentsScreen` hosts both owned screens: checked document pages → exact-text preview → separate index consent → ready index → document-bound chat → source page. Local composers stay mounted across these views. It rechecks readiness before queuing, approving and sending, and refuses changed/missing source versions when opening citations.
- Explicit `Save draft` stores text and its optional document/version/name inside the existing owner-scoped conversation payload. Reopen that conversation after restarting to restore it. Saved drafts contain no request IDs or consent; queuing consumes the draft in the same conditional write that creates the queued turn. Unsaved edits remain separately cached per conversation while mounted, with a visible save status.

## Wiring handoff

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
12. Supply `copyText(text): Promise<void>` from the platform clipboard adapter. Without it, the copy action is hidden. Do not log or upload the copied reply. Verify clipboard success/failure and the native delete confirmation on Android.
13. Pass `onReviewToolProposal={createToolProposalReviewer({ calendar: createCalendarAction(...), createRequestId: randomUUID })}` to ChatScreen. Backend: bind `CHAT_TOOLS` to `[CALENDAR_DRAFT_TOOL]` from `apps/backend/src/features/chat/chat-tools.ts`; its arguments already match CalendarDraft fields. When tools are offered, the server adds today's Asia/Ho_Chi_Minh date to the instructions.
14. To integrate the combined feature, mount exported `ChatDocumentsScreen` with `service` (ChatService), `documents` (DocumentService), stable `ragTools` (`service: RagIndexService`, `requestConsent(content)`), the chat `requestConsent`, and optional `importTools`/`copyText`. It owns the document/chat view transition and source-page callback, so root need not duplicate that orchestration. Index consent receives only checked pages and must enforce provider/data eligibility; chat consent remains separate. No retrieval endpoint, worker registration or provider wiring is invented by this host.

Only the current prompt is passed to the transport. Sending conversation history requires a separately agreed consent/context contract; private history must not enter Gemini Free by default.

Document questions use the existing RAG document/version reference, not a concatenation of document text into the prompt. The combined host does not automatically send questions after indexing, does not silently turn failed RAG questions into ordinary chat, and never treats source navigation as upload consent. A restored document draft retains that binding; an unavailable/expired index must be prepared again or explicitly removed from the composer. Only drafts acknowledged by `Save draft` survive cold start; uncommitted typing is not autosaved.

## Limits and pending work

The local storage has explicit capacity errors rather than silent truncation: 100 conversations, 100 turns/conversation, 2,000,000 JSON characters/conversation and 100,000 answer characters/turn. Prompt limits follow the spec: 12,000 characters and 2 MiB. These local capacity ceilings do not replace server per-user quotas.

Pending: root/navigation integration, binding Phát's retriever and tool definitions in the backend, `POST /v1/chat/continue` tool continuations, report integration owned by Phát, root injection of the platform clipboard adapter and native UI/device acceptance (stream behaviour of `expo/fetch` on real Android networks is untested). Saved drafts and queued turns are durable. Autosaving every keystroke is not implemented; the screen explicitly labels unsaved typing. Nothing retries a possibly sent request automatically.

## Verification

Use the existing mobile suite:

```sh
npm run mobile:check
```

Tests exercise real in-memory SQLite through Node's SQLite engine, mocked transport events and fake clocks. They do not establish Expo/Android layout, native storage compatibility, real provider behavior or release readiness.

STORE-RULES: reviewed. Relevant requirements: BR-06/08/09/25, UI-01–04, SEC-02 and DATA-01. No acceptance or release gate has been marked complete.
