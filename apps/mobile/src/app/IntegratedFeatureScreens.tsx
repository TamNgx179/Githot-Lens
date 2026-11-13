import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { ActivityIndicator, Text } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import { randomUUID } from 'expo-crypto';
import * as Picker from 'expo-document-picker';
import { deleteAsync } from 'expo-file-system/legacy';
import { AttachmentPanel } from '../features/documents/components/AttachmentPanel';
import { AttachmentSelection } from '../features/documents/services/attachment-selection';
import { DocumentProcessor } from '../features/documents/services/document-processor';
import { DocumentImportController, type PickedFile, type ImportItem } from '../features/documents/services/document-import-controller';
import { createNativeDocumentSource } from '../features/documents/services/native-document-source';
import { createDeviceSampler, readAvailableStorage } from '../features/documents/services/device-state-reader';
import { readCapabilities } from '../features/documents/services/native-binding';
import { LensDocuments } from '../../modules/documents';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import type { LocalFeatures } from './local-feature-runtime';
import { ConnectedChatScreen, ConnectedDocumentsScreen } from './ConnectedFeatureScreens';

export function IntegratedChatScreen() {
  return <ConnectedChatScreen />;
}
export function IntegratedDocumentsScreen() {
  return <ConnectedDocumentsScreen />;
}

/** Retained integration for later use; the user-selected original Thanh screen does not mount it. */
export function NativeImport({ features, onComplete }: { features: LocalFeatures; onComplete(): void }) {
  const { t } = usePreferences();
  const feedback = useFeedback();
  const selection = useMemo(() => new AttachmentSelection(features), [features]);
  const [snapshot, setSnapshot] = useState(() => selection.snapshot());
  const [busy, setBusy] = useState(false);
  const [items, setItems] = useState<ImportItem[]>([]);
  const files = useRef<PickedFile[]>([]);
  const locked = useRef(false), alive = useRef(true);
  const inspection = useRef<AbortController | null>(null);
  const current = () => alive.current && features.isCurrent();
  const capability = readCapabilities(LensDocuments);
  const controller = useMemo(() => new DocumentImportController({ session: features,
    availableStorageBytes: () => readAvailableStorage(LensDocuments),
    createSource: file => createNativeDocumentSource({ binding: LensDocuments, uri: file.uri, createTaskId: randomUUID }),
    createProcessor: onProgress => new DocumentProcessor({ store: features.documentStore, session: features, createId: randomUUID,
      now: Date.now, onProgress, sampleDevice: createDeviceSampler({ binding: LensDocuments, isForeground: () => AppState.currentState === 'active' }) }),
    onChange: next => { if (current()) setItems(next); },
  }), [features]);
  const clearFiles = async () => {
    const old = files.current; files.current = [];
    // Only picker-owned copies in this app's cache, never user source content:// files.
    for (const file of old) if (file.uri.startsWith('file://') && file.uri.includes('/cache/')) await deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
  };
  useEffect(() => {
    alive.current = true;
    const detach = features.onStop(() => { inspection.current?.abort(); controller.cancel(); void clearFiles(); });
    return () => { alive.current = false; inspection.current?.abort(); controller.cancel(); detach(); void clearFiles(); };
  }, [features, controller]);
  const run = async (action: () => Promise<void>) => {
    if (locked.current || !current()) return;
    locked.current = true; setBusy(true);
    try { await action(); }
    catch { if (current()) feedback.show(t('File operation did not complete. Check file type, size, storage and processing status.', 'Thao tác tệp chưa hoàn tất. Kiểm tra loại tệp, dung lượng, bộ nhớ và trạng thái xử lý.'), 'error'); }
    finally { locked.current = false; if (current()) setBusy(false); }
  };
  const pick = (replaceId?: string) => run(async () => {
    const result = await Picker.getDocumentAsync({ multiple: false, copyToCacheDirectory: true,
      type: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'] });
    if (result.canceled) return;
    const asset = result.assets[0];
    const file: PickedFile = { id: randomUUID(), name: asset.name, uri: asset.uri,
      kind: asset.mimeType === 'application/pdf' ? 'pdf' : 'image', sizeBytes: asset.size ?? null };
    const source = createNativeDocumentSource({ binding: LensDocuments, uri: file.uri, createTaskId: randomUUID });
    inspection.current = new AbortController();
    try {
      const metadata = await source.inspect(inspection.current.signal);
      if (!current()) throw new Error('SESSION_CHANGED');
      file.kind = metadata.kind; file.sizeBytes = metadata.sizeBytes; file.pdfPages = metadata.kind === 'pdf' ? metadata.pageCount : undefined;
      const entry = { id: file.id, name: file.name, metadata: { kind: file.kind, sizeBytes: file.sizeBytes, pdfPages: file.pdfPages } };
      const previous = replaceId ? files.current.find(item => item.id === replaceId) : undefined;
      const next = replaceId ? selection.replace(replaceId, entry) : selection.add(entry);
      files.current = replaceId ? files.current.map(item => item.id === replaceId ? file : item) : [...files.current, file];
      setSnapshot(next);
      if (previous?.uri.startsWith('file://') && previous.uri.includes('/cache/')) await deleteAsync(previous.uri, { idempotent: true });
    } catch (error) {
      if (file.uri.startsWith('file://') && file.uri.includes('/cache/')) await deleteAsync(file.uri, { idempotent: true }).catch(() => undefined);
      throw error;
    } finally { inspection.current = null; await source.release(); }
  });
  return <View style={{ gap: 12 }}>
    {!capability.ocr && <Text>{t('Native OCR is unavailable in this build. Text import remains available.', 'Bản này chưa có OCR native. Bạn vẫn nhập được nội dung chữ.')}</Text>}
    {capability.ocr && <AttachmentPanel snapshot={snapshot} busy={busy} onAdd={() => void pick()} onReplace={id => void pick(id)}
      onRemove={id => { void run(async () => {
        const file = files.current.find(item => item.id === id);
        setSnapshot(selection.remove(id)); files.current = files.current.filter(item => item.id !== id);
        if (file?.uri.startsWith('file://') && file.uri.includes('/cache/')) await deleteAsync(file.uri, { idempotent: true });
      }); }} onProcessLocal={() => void run(async () => {
        if (items.some(item => item.documentId && ['paused', 'partial', 'cancelled'].includes(item.status))) throw new Error('RESUME_EXISTING_DOCUMENT');
        const result = await controller.importAll(files.current);
        if (!current()) return;
        onComplete();
        const complete = result.every(item => item.status === 'ready');
        feedback.show(complete ? t('Documents saved on this device.', 'Đã lưu tài liệu trên thiết bị.') : t('Processing paused or partial. Review progress below.', 'Xử lý tạm dừng hoặc một phần. Kiểm tra tiến độ bên dưới.'), complete ? 'success' : 'info');
      })} />}
    {busy && <><ActivityIndicator accessibilityLabel={t('Processing files', 'Đang xử lý tệp')} />
      <Button onPress={() => { inspection.current?.abort(); controller.cancel(); }}>{t('Stop processing', 'Dừng xử lý')}</Button></>}
    {items.map(item => <View key={item.fileId} style={{ gap: 4 }}><Text accessibilityLiveRegion="polite">{item.name}: {item.status} · {item.pagesDone}/{item.pageCount ?? '?'}{item.errorCode ? ` · ${item.errorCode}` : ''}</Text>
      {item.documentId && ['paused', 'partial', 'cancelled'].includes(item.status) && <Button disabled={busy} onPress={() => void run(async () => {
        const file = files.current.find(file => file.id === item.fileId); if (!file) throw new Error('RESELECT_ORIGINAL_FILE');
        await controller.resume(file, item.documentId!); if (current()) onComplete();
      })}>{t('Resume saved document', 'Tiếp tục tài liệu đã lưu')}</Button>}</View>)}
  </View>;
}
