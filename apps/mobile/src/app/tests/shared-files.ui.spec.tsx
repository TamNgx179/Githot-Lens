import React from 'react';
import { AppState } from 'react-native';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { Text } from 'react-native';
import { nativeFeatureTools } from '../native-feature-tools';
import { useSharedFiles, type SharedFileSource } from '../use-shared-files';
jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-crypto', () => ({ randomUUID: () => `synthetic-${++mockId}` }));
jest.mock('../../../modules/documents', () => ({ get LensDocuments() { return mockNative; } }));
jest.mock('expo-file-system', () => ({ Paths: { cache: { uri: 'file:///cache/' } }, File: class {
  uri: string; exists = true; constructor(mockUri: string) { this.uri = mockUri; } delete() { mockDeleted.push(this.uri); }
} }));
let mockId = 0, mockNative: any, current = true, onState: ((state: string) => void) | undefined;
const mockDeleted: string[] = [];
const raw = (name: string, kind = 'image') => ({ uri: `file:///cache/lens-shared/claimed-1/${name}`, name, kind, sizeBytes: 10 });
const tools = () => nativeFeatureTools({ ownerId: 'a', isCurrent: () => current, documentStore: {} as any });
let result: ReturnType<typeof useSharedFiles>;
function Harness({ source }: { source: SharedFileSource | null }) { result = useSharedFiles(source); return <Text>{result.sharedFiles?.length ?? 0}</Text>; }
beforeEach(() => { current = true; mockDeleted.length = 0; mockNative = { takeSharedFiles: jest.fn(async () => []) };
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, callback) => { onState = callback as any; return { remove: jest.fn() }; }); });
afterEach(() => { cleanup(); jest.restoreAllMocks(); });

it('waits while signed out and gives the share to the first ready session, once', async () => {
  mockNative.takeSharedFiles.mockResolvedValueOnce([raw('a.png')]);
  const view = await render(<Harness source={null} />);
  expect(mockNative.takeSharedFiles).not.toHaveBeenCalled();
  const source = tools(); await view.rerender(<Harness source={source} />);
  await waitFor(() => expect(result.sharedFiles?.map(file => file.name)).toEqual(['a.png']));
  await act(async () => { onState?.('active'); });
  expect(result.sharedFiles).toHaveLength(1);
  await act(async () => { result.clearSharedFiles(); }); expect(result.sharedFiles).toBeNull(); expect(mockDeleted).toEqual([]);
});
it('claims a warm-start share on foreground and drops an unopened older one', async () => {
  await render(<Harness source={tools()} />);
  for (const name of ['old.png', 'new.png']) {
    mockNative.takeSharedFiles.mockResolvedValueOnce([raw(name)]);
    await act(async () => { onState?.('active'); });
  }
  expect(result.sharedFiles?.[0].name).toBe('new.png'); expect(mockDeleted).toEqual([raw('old.png').uri]);
});
it('deletes adopted files on sign-out and never shows them to the next account', async () => {
  mockNative.takeSharedFiles.mockResolvedValueOnce([raw('a.png')]);
  const first = tools(), view = await render(<Harness source={first} />);
  await waitFor(() => expect(result.sharedFiles).toHaveLength(1));
  await view.rerender(<Harness source={tools()} />); first.dispose();
  expect(result.sharedFiles).toBeNull(); expect(mockDeleted).toEqual([raw('a.png').uri]);
});
it('deletes files when the session changes while claiming', async () => {
  mockNative.takeSharedFiles.mockImplementation(async () => { current = false; return [raw('a.png')]; });
  await expect(tools().takeSharedFiles()).resolves.toEqual([]); expect(mockDeleted).toEqual([raw('a.png').uri]);
});
it('rejects malformed, oversized or mixed native batches and deletes only app-cache copies', async () => {
  for (const batch of [[raw('a.png'), { ...raw('b.png'), uri: 'content://other/b' }], ['1', '2', '3', '4'].map(name => raw(name)), [raw('a.png'), raw('b.txt', 'text')], [raw('a.exe', 'exe')]]) {
    mockNative.takeSharedFiles.mockResolvedValueOnce(batch); expect(await tools().takeSharedFiles()).toEqual([]);
  }
  expect(mockDeleted).toHaveLength(8); expect(mockDeleted.some(uri => uri.startsWith('content:'))).toBe(false);
  mockNative.takeSharedFiles.mockResolvedValueOnce(null); expect(await tools().takeSharedFiles()).toEqual([]);
  mockNative = {}; expect(await tools().takeSharedFiles()).toEqual([]);
});
