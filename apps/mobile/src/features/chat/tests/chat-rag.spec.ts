import { chatFixture } from '../../documents/tests/fixtures';
import type { ChatStreamEvent, ChatTransport, ChatTransportInput } from '../types/chat.types';

const rag = { documentId: 'document-1', version: 2 };
const sources = [{ chunkId: 'v2:p1:c1', page: 1 }, { chunkId: 'v2:p3:c1', page: 3 }];

function scripted(events: ChatStreamEvent[], seen: ChatTransportInput[] = []): ChatTransport {
  return { async *stream(input) { seen.push(input); for (const event of events) yield event; } };
}

describe('chat turns with RAG, citations and tool proposals', () => {
  let fixture: ReturnType<typeof chatFixture> | undefined;
  afterEach(() => { fixture?.close(); fixture = undefined; });

  async function prepare(transport: ChatTransport, selection: typeof rag | null = rag) {
    fixture = chatFixture(transport);
    const conversation = await fixture.service.create();
    const turn = await fixture.service.queue(conversation.id, 'Ai phụ trách lịch?', selection ?? undefined);
    const consent = { ...fixture.consent(conversation.id, turn), ...(selection ? { rag: { ...selection } } : {}), disclosureVersion: 'v1' };
    return { fixture, conversation, turn, consent };
  }

  it('stores sources, model and only allowlisted citations; sends the selection with private default', async () => {
    const seen: ChatTransportInput[] = [];
    const { fixture, conversation, turn, consent } = await prepare(scripted([
      { type: 'accepted', model: 'fake-1' },
      { type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources },
      { type: 'delta', text: 'Tâm [[v2:p1:c1]]' },
      { type: 'complete', finishReason: 'stop', citations: [{ chunkId: 'v2:p1:c1', page: 1 }, { chunkId: 'v9:p1:c1', page: 1 }] },
    ], seen));
    expect(turn.rag).toEqual(rag);
    const result = await fixture.service.send(conversation.id, turn.id, consent);
    expect(seen[0]).toMatchObject({ rag, dataClass: 'private', disclosureVersion: 'v1' });
    expect(result.turns[0]).toMatchObject({
      status: 'complete', model: 'fake-1', sourceStatus: 'ok', sources, citations: [{ chunkId: 'v2:p1:c1', page: 1 }],
    });
  });

  it('records insufficient sources as a complete turn without answer text', async () => {
    const { fixture, conversation, turn, consent } = await prepare(scripted([
      { type: 'sources', status: 'insufficient_sources', documentId: 'document-1', version: 2, sources: [] },
      { type: 'complete', finishReason: 'insufficient_sources', citations: [] },
    ]));
    const result = await fixture.service.send(conversation.id, turn.id, consent);
    expect(result.turns[0]).toMatchObject({ status: 'complete', sourceStatus: 'insufficient_sources', answer: '', citations: [] });
  });

  it('binds local filename and selected pages to consent and drops the correct chunk on a forged page', async () => {
    const selection = { ...rag, name: 'Lịch học.pdf', pages: [1, 3] };
    const { fixture, conversation, turn, consent } = await prepare(scripted([
      { type: 'sources', status: 'ok', ...rag, sources },
      { type: 'delta', text: 'Lịch [[v2:p1:c1]]' },
      { type: 'complete', citations: [{ ...sources[0], page: 3 }] },
    ]), selection);
    selection.pages[0] = 2;
    expect(turn.rag).toEqual({ ...rag, name: selection.name, pages: [1, 3] });
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('CONSENT_REQUIRED');
    const result = await fixture.service.send(conversation.id, turn.id, { ...consent, rag: turn.rag });
    expect(result.turns[0].citations).toEqual([]);
  });

  it('consent must name exactly the selected document version', async () => {
    const { fixture, conversation, turn, consent } = await prepare(scripted([]));
    await expect(fixture.service.send(conversation.id, turn.id, { ...consent, rag: { documentId: 'document-1', version: 3 } })).rejects.toThrow('CONSENT_REQUIRED');
    await expect(fixture.service.send(conversation.id, turn.id, { ...consent, rag: undefined })).rejects.toThrow('CONSENT_REQUIRED');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('queued');
  });

  it('plain chat consent cannot carry a document', async () => {
    const { fixture, conversation, turn, consent } = await prepare(scripted([]), null);
    await expect(fixture.service.send(conversation.id, turn.id, { ...consent, rag })).rejects.toThrow('CONSENT_REQUIRED');
  });

  it('rejects server sources outside the exact page set before displaying the answer', async () => {
    const selection = { ...rag, pages: [1] };
    const { fixture, conversation, turn, consent } = await prepare(scripted([
      { type: 'sources', status: 'ok', ...rag, sources },
      { type: 'delta', text: 'Unapproved' }, { type: 'complete' },
    ]), selection);
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('INVALID_STREAM');
    expect((await fixture.service.read(conversation.id)).turns[0].answer).toBe('');
  });

  it.each<[string, ChatStreamEvent[]]>([
    ['delta before sources', [{ type: 'delta', text: 'x' }]],
    ['sources for another version', [{ type: 'sources', status: 'ok', documentId: 'document-1', version: 1, sources }]],
    ['sources twice', [{ type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources }, { type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources }]],
    ['insufficient with sources', [{ type: 'sources', status: 'insufficient_sources', documentId: 'document-1', version: 2, sources }]],
    ['duplicate chunk ids', [{ type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources: [sources[0], sources[0]] }]],
    ['tool call in a document answer', [{ type: 'sources', status: 'ok', documentId: 'document-1', version: 2, sources }, { type: 'tool_call', callId: 'c', name: 'propose_calendar_draft', arguments: {} }]],
    ['complete without sources', [{ type: 'complete', citations: [] }]],
  ])('rejects %s', async (_name, events) => {
    const { fixture, conversation, turn, consent } = await prepare(scripted(events));
    await expect(fixture.service.send(conversation.id, turn.id, consent)).rejects.toThrow('INVALID_STREAM');
    expect((await fixture.service.read(conversation.id)).turns[0].status).toBe('failed');
  });

  it('persists tool proposals only with a complete answer', async () => {
    const proposal = { callId: 'call-1', name: 'propose_calendar_draft', arguments: { title: 'Họp' } };
    const ok = await prepare(scripted([{ type: 'delta', text: 'Đề xuất' }, { type: 'tool_call', ...proposal }, { type: 'complete' }]), null);
    const result = await ok.fixture.service.send(ok.conversation.id, ok.turn.id, ok.consent);
    expect(result.turns[0].toolProposals).toEqual([proposal]);
    ok.fixture.close();

    fixture = undefined;
    const broken = await prepare(scripted([{ type: 'delta', text: 'Đề xuất' }, { type: 'tool_call', ...proposal }]), null);
    await expect(broken.fixture.service.send(broken.conversation.id, broken.turn.id, broken.consent)).rejects.toThrow('STREAM_INTERRUPTED');
    expect((await broken.fixture.service.read(broken.conversation.id)).turns[0]).toMatchObject({ status: 'interrupted' });
    expect((await broken.fixture.service.read(broken.conversation.id)).turns[0].toolProposals).toBeUndefined();
  });

  it('rejects malformed tool proposals and more than five', async () => {
    const bad = await prepare(scripted([{ type: 'tool_call', callId: 'c', name: 'Bad Name', arguments: {} }]), null);
    await expect(bad.fixture.service.send(bad.conversation.id, bad.turn.id, bad.consent)).rejects.toThrow('INVALID_STREAM');
    bad.fixture.close();
    fixture = undefined;
    const many = Array.from({ length: 6 }, (_v, i): ChatStreamEvent => ({ type: 'tool_call', callId: `c${i}`, name: 'propose_calendar_draft', arguments: {} }));
    const flood = await prepare(scripted(many), null);
    await expect(flood.fixture.service.send(flood.conversation.id, flood.turn.id, flood.consent)).rejects.toThrow('INVALID_STREAM');
  });

  it('rejects an invalid RAG selection when queueing', async () => {
    fixture = chatFixture();
    const conversation = await fixture.service.create();
    await expect(fixture.service.queue(conversation.id, 'q', { documentId: 'x', version: 1 })).rejects.toThrow('INVALID_RAG_SELECTION');
    await expect(fixture.service.queue(conversation.id, 'q', { documentId: 'document-1', version: 0 })).rejects.toThrow('INVALID_RAG_SELECTION');
  });
});
