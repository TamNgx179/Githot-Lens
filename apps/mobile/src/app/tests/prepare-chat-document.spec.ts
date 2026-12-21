import { waitForChatDocument } from '../prepare-chat-document';

const selection = { documentId: 'document-a', version: 3, pages: [2, 4] };
function fixture() {
  return { canAsk: jest.fn(async () => false), refresh: jest.fn(async () => ({ documentId: 'document-a', version: 3, phase: 'indexing' as const })) };
}
it('waits for the exact selected page index without uploading or replacing it', async () => {
  const rag = fixture(); rag.canAsk.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect(await waitForChatDocument(rag, selection, new AbortController().signal, () => true)).toBe(true);
  expect(rag.canAsk).toHaveBeenLastCalledWith('document-a', 3, [2, 4]);
  expect(rag.refresh).toHaveBeenCalledTimes(1);
});
it('stops waiting promptly when cancelled even if a status read never returns', async () => {
  const rag = fixture(), abort = new AbortController();
  rag.refresh.mockImplementation(() => new Promise(() => {}));
  const pending = waitForChatDocument(rag, selection, abort.signal, () => true);
  await Promise.resolve(); await Promise.resolve(); abort.abort();
  await expect(pending).rejects.toThrow('CANCELLED');
});
it('never starts a read after session change or an already cancelled request', async () => {
  const rag = fixture(), abort = new AbortController(); abort.abort();
  expect(await waitForChatDocument(rag, selection, abort.signal, () => true)).toBe(false);
  expect(await waitForChatDocument(rag, selection, new AbortController().signal, () => false)).toBe(false);
  expect(rag.canAsk).not.toHaveBeenCalled();
});
it('bounds polling and surfaces timeout without resubmission', async () => {
  const rag = fixture(), pause = jest.fn(async () => {});
  await expect(waitForChatDocument(rag, selection, new AbortController().signal, () => true, pause)).rejects.toThrow('TIMEOUT');
  expect(rag.refresh).toHaveBeenCalledTimes(40); expect(pause).toHaveBeenCalledTimes(39);
});
