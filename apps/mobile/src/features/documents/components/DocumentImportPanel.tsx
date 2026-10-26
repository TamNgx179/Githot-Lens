import { useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { ActivityIndicator, Button, Text, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { DocumentError } from '../types/document.types';
import type { DocumentImportController, ImportItem, PickedFile } from '../services/document-import-controller';

export interface DocumentImportTools {
  /** System picker only; cancellation returns []. Never uploads files. */
  pickFiles(): Promise<PickedFile[]>;
  /** A controller bound to the current owner, local storage and native source. */
  createController(onChange: (items: ImportItem[]) => void): Pick<DocumentImportController, 'importAll' | 'resume' | 'cancel'>;
}

export interface DocumentImportPanelProps {
  tools: DocumentImportTools;
  /** Changes with the owning DocumentService/session, invalidating picker callbacks. */
  scope: object;
  onSettled(): void;
  /** Saved, non-running document selected from local history after recovery/restart. */
  resumeDocument?: { documentId: string; version: number; name: string; pagesDone: number; pageCount: number } | null;
}

/** Foreground local extraction. Resumption is explicit and keeps original file/checkpoint IDs. */
export function DocumentImportPanel({ tools, scope, onSettled, resumeDocument }: DocumentImportPanelProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [items, setItems] = useState<ImportItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  const generation = useRef(0);
  const lock = useRef(false);
  const stopRequested = useRef(false);
  const files = useRef<PickedFile[]>([]);
  const controller = useRef<ReturnType<DocumentImportTools['createController']> | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const resumeTarget = useRef(resumeDocument);
  resumeTarget.current = resumeDocument;

  useEffect(() => {
    const version = ++generation.current;
    files.current = [];
    lock.current = false;
    setItems([]); setBusy(false); setStopping(false); setError('');
    try {
      controller.current = tools.createController((changes) => {
        if (generation.current !== version) return;
        // A resumed/waiting file may be processed alone; keep the rest of this batch visible.
        setItems((previous) => previous.map((item) => {
          const change = changes.find((change) => change.fileId === item.fileId);
          return change ? { ...change, pagesDone: Math.max(item.pagesDone, change.pagesDone), pageCount: change.pageCount ?? item.pageCount } : item;
        })
          .concat(changes.filter((change) => !previous.some((item) => item.fileId === change.fileId))));
      });
    } catch { setError(t('File processing is unavailable.', 'Chưa xử lý được tệp.')); }
    return () => {
      generation.current += 1;
      controller.current?.cancel();
      controller.current = null;
    };
  }, [tools, scope]);

  const execute = async (operation: (active: NonNullable<typeof controller.current>, version: number) => Promise<void>) => {
    if (lock.current || !controller.current) return;
    const version = generation.current;
    const active = controller.current;
    lock.current = true; stopRequested.current = false; setBusy(true); setStopping(false); setError('');
    try { await operation(active, version); }
    catch (cause) {
      if (generation.current === version) setError(importError(cause instanceof DocumentError ? cause.code : '', t));
    } finally {
      if (generation.current === version) {
        lock.current = false; setBusy(false); setStopping(false);
        try { settled.current(); } catch { /* A view observer cannot change persisted import status. */ }
      }
    }
  };

  const pick = () => execute(async (active, version) => {
    const picked = await tools.pickFiles();
    if (generation.current !== version || stopRequested.current || picked.length === 0) return;
    // Keep the last valid batch if admission fails before the first controller notification.
    const previousFiles = files.current;
    const previousItems = items;
    files.current = picked.map((file) => ({ ...file }));
    setItems([]);
    try { await active.importAll(files.current); }
    catch (cause) {
      if (generation.current === version) { files.current = previousFiles; setItems(previousItems); }
      throw cause;
    }
  });

  const resume = (item: ImportItem) => execute(async (active) => {
    const file = files.current.find((candidate) => candidate.id === item.fileId);
    if (!file) throw new DocumentError('SOURCE_UNAVAILABLE');
    if (item.documentId) await active.resume(file, item.documentId);
    else await active.importAll([file]);
  });

  const resumeSaved = () => execute(async (active, version) => {
    const target = resumeDocument;
    if (!target) return;
    const picked = await tools.pickFiles();
    if (generation.current !== version || stopRequested.current || picked.length === 0 ||
      resumeTarget.current?.documentId !== target.documentId || resumeTarget.current.version !== target.version) return;
    if (picked.length !== 1) throw new DocumentError('RESUME_ONE_FILE');
    files.current = picked.map((file) => ({ ...file }));
    setItems([{ fileId: files.current[0].id, name: target.name, status: 'waiting', documentId: target.documentId, pagesDone: target.pagesDone, pageCount: target.pageCount }]);
    // The processor re-inspects bytes, checksum, kind and page count against the saved record.
    await active.resume(files.current[0], target.documentId);
  });

  return <View style={{ gap: 12 }}>
    <Text variant="titleMedium">{t('Import PDF or images', 'Nhập PDF hoặc ảnh')}</Text>
    <Text>{t('Up to 3 files · 25 MB · 50 PDF pages. Processed on device.', 'Tối đa 3 tệp · 25 MB · 50 trang PDF. Xử lý trên máy.')}</Text>
    <Button mode="contained-tonal" contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void pick()}>
      {t('Choose files', 'Chọn tệp')}
    </Button>
    {resumeDocument && <View style={{ gap: 8 }}>
      <Text>{t(`Continue “${resumeDocument.name}”: choose the original file.`, `Tiếp tục “${resumeDocument.name}”: chọn lại tệp gốc.`)}</Text>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void resumeSaved()}>
        {t('Choose original file', 'Chọn tệp gốc')}
      </Button>
    </View>}
    {busy && <ActivityIndicator accessibilityLabel={t('Importing', 'Đang nhập')} />}
    {busy && <Button contentStyle={{ minHeight: 48 }} disabled={stopping} onPress={() => {
      stopRequested.current = true; setStopping(true); controller.current?.cancel();
    }}>{t('Stop after this page', 'Dừng sau trang này')}</Button>}
    {stopping && <Text accessibilityLiveRegion="polite">{t('Stopping · pages are kept.', 'Đang dừng · giữ các trang đã xử lý.')}</Text>}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    {items.map((item) => <View key={item.fileId} style={{ padding: 12, gap: 8, borderRadius: 12, backgroundColor: theme.colors.surface }}>
      <Text variant="titleSmall">{item.name}</Text>
      <Text accessibilityLiveRegion="polite">{importStatus(item, t)}</Text>
      <Text>{t(`Saved pages: ${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''}`, `Trang đã lưu: ${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''}`)}</Text>
      {!!item.errorCode && <Text style={{ color: theme.colors.error }}>{importError(item.errorCode, t)}</Text>}
      {item.status !== 'ready' && item.status !== 'processing' && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void resume(item)}>
        {item.documentId ? t('Continue', 'Tiếp tục') : t('Process', 'Xử lý')}
      </Button>}
    </View>)}
  </View>;
}

type Translate = (...copy: readonly string[]) => string;

function importStatus(item: ImportItem, t: Translate): string {
  switch (item.status) {
    case 'waiting': return t('Waiting', 'Đang chờ');
    case 'processing': return t('Recognizing text', 'Đang nhận dạng chữ');
    case 'ready': return t('Saved', 'Đã lưu');
    case 'paused': return t('Paused', 'Tạm dừng');
    case 'partial': return t('Partly processed', 'Xử lý một phần');
    case 'cancelled': return t('Stopped', 'Đã dừng');
    default: return t('Failed', 'Lỗi');
  }
}

function importError(code: string, t: Translate): string {
  switch (code) {
    case 'RESUME_ONE_FILE': return t('Choose only the original file.', 'Chỉ chọn đúng tệp gốc.');
    case 'ATTACHMENTS_INVALID': case 'DUPLICATE_ATTACHMENT': return t('Check file count, size and page limits.', 'Kiểm tra số tệp, dung lượng và số trang.');
    case 'DISK_FULL': return t('Not enough storage.', 'Không đủ bộ nhớ.');
    case 'OUT_OF_MEMORY': return t('Not enough RAM. Close other apps.', 'Thiếu RAM, hãy đóng bớt app.');
    case 'DEVICE_PAUSED': return t('Paused due to device state. Continue when ready.', 'Tạm dừng do trạng thái máy. Tiếp tục khi sẵn sàng.');
    case 'SOURCE_CHANGED': case 'SOURCE_UNAVAILABLE': return t('Original file changed or missing. Choose it again.', 'Tệp gốc đã đổi hoặc mất, hãy chọn lại.');
    case 'CANCELLED': return t('Stopped. Tap continue when ready.', 'Đã dừng. Bấm tiếp tục khi sẵn sàng.');
    default: return t('Could not process this file. Saved pages are kept.', 'Không xử lý được tệp. Trang đã lưu vẫn giữ.');
  }
}
