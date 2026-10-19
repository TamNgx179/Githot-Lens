# Chat API — Thanh

`POST /v1/chat/stream` behind `AccessTokenGuard`. The server stores no prompt or answer; it only
checks the request, calls Phát's `AiGateway` and normalises the provider stream into envelope v1.

## Request

```json
{
  "requestId": "…", "conversationId": "…", "prompt": "≤ 12,000 chars",
  "consent": { "id": "…", "disclosureVersion": "v1", "dataClass": "demo | private" },
  "rag": { "documentId": "…", "version": 3 }
}
```

Owner always comes from the access token; extra fields are rejected by the global ValidationPipe.

## Refusals before streaming (plain HTTP JSON `{ code }`)

| Status | Code | When |
| --- | --- | --- |
| 400 | `INVALID_PROMPT`, `RAG_INVALID_QUESTION` | blank/NUL prompt, question rejected by retriever |
| 403 | `PROVIDER_NOT_ELIGIBLE` | `dataClass: private` and the active provider is not in `CHAT_PRIVATE_DATA_PROVIDERS` |
| 404 / 409 / 410 | `RAG_INDEX_NOT_FOUND` / `RAG_INDEX_STALE` / `RAG_INDEX_EXPIRED` | owner/version/model/TTL checks of the index |
| 409 | `REQUEST_IN_PROGRESS`, `REQUEST_REPLAYED`, `RETRY_LIMIT` | same requestId active, already answered/partial, or >2 retries before data |
| 413 | `PROMPT_TOO_LONG` | over 12,000 characters |
| 429 | `CHAT_BUSY`, `CHAT_RATE_LIMITED`, `CHAT_DAILY_LIMIT`, `PROVIDER_COOLDOWN`, `PROVIDER_QUOTA_EXHAUSTED` | 1 concurrent, 10/min, 50 per rolling 24 h per owner; provider gate; `retryAfterMs` when known |
| 503 | `RAG_UNAVAILABLE` | RAG asked but no retriever bound or retriever failed unexpectedly |

## Stream (`text/event-stream`)

Each frame: `event: <type>`, `id: <seq>`, `data: <JSON>`; `seq` starts at 0 with no gaps.

`accepted` → (`sources` when RAG) → `delta`* → `tool_call`* → `complete` | `error`.

- `sources.status = insufficient_sources` is followed directly by `complete` with `finishReason: insufficient_sources`; the provider is not called (BR-26).
- Tool calls are re-validated against `CHAT_TOOLS` and released only right before `complete`; a failing stream drops them. RAG requests get no tools.
- `complete.citations` contains only `[[chunkId]]` markers that belong to the retrieved sources; `invalidCitations` counts the rest.
- `error` carries `code`, `retryable`, `partial` and optional `retryAfterMs`; no provider text or stack.
- Client disconnect aborts the provider request.

## Wiring status

- Tâm: `ChatModule` is now imported by `AppModule`; trusted principal ownership reaches the AI budget. `GET /v1/chat/capabilities` exposes availability without credentials. Missing optional AI config keeps the app running with sending disabled; the strict standalone AI config reader still rejects invalid explicit provider configuration.
- Codex Chat sending is currently refused with `PROVIDER_CAPABILITY_UNAVAILABLE` because a hard output-token cap is not proven. This is an explicit capability gate, not an automatic provider fallback.
- Phát: bind `CHAT_RAG_RETRIEVER` to rag-core retrieval (owner/document/version scoped). Tool owners bind `CHAT_TOOLS`.
- Env: `CHAT_PRIVATE_DATA_PROVIDERS` (comma list, default empty). Leave empty for Gemini Free; set `codex` only for the demo server after the team confirms the plan terms.
- `ChatAdmission` is in-memory per process; move to Redis before running more than one API instance.

## Tests

`apps/backend/test/chat.spec.ts` (service, admission, RAG, tool calls) and `chat-http.spec.ts` (Nest + supertest SSE). They use scripted/fake providers only and are not evidence for AC-04/AC-16/AC-27.
