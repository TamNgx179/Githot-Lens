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
    } catch { setError(t('Local file processing is unavailable.', 'Xử lý tệp local chưa khả dụng.')); }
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
    <Text>{t('Up to 3 files · 25 MB/file · 50 pages/PDF. Text recognition runs on this device; no cloud upload.', 'Tối đa 3 tệp · 25 MB/tệp · 50 trang/PDF. Nhận dạng chữ trên thiết bị; không tải lên cloud.')}</Text>
    <Button mode="contained-tonal" contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void pick()}>
      {t('Choose files', 'Chọn tệp')}
    </Button>
    {resumeDocument && <View style={{ gap: 8 }}>
      <Text>{t(`Continue “${resumeDocument.name}”: choose its original file. Saved pages are retained; a different file is refused.`, `Tiếp tục “${resumeDocument.name}”: chọn lại tệp gốc. Giữ các trang đã lưu; từ chối tệp khác.`)}</Text>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void resumeSaved()}>
        {t('Choose original file and resume', 'Chọn tệp gốc và tiếp tục')}
      </Button>
    </View>}
    {busy && <ActivityIndicator accessibilityLabel={t('Importing local files', 'Đang nhập tệp local')} />}
    {busy && <Button contentStyle={{ minHeight: 48 }} disabled={stopping} onPress={() => {
      stopRequested.current = true; setStopping(true); controller.current?.cancel();
    }}>{t('Stop after current page', 'Dừng sau trang hiện tại')}</Button>}
    {stopping && <Text accessibilityLiveRegion="polite">{t('Stopping · saved pages will be kept.', 'Đang dừng · các trang đã lưu được giữ lại.')}</Text>}
    {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    {items.map((item) => <View key={item.fileId} style={{ padding: 12, gap: 8, borderRadius: 12, backgroundColor: theme.colors.surface }}>
      <Text variant="titleSmall">{item.name}</Text>
      <Text accessibilityLiveRegion="polite">{importStatus(item, t)}</Text>
      <Text>{t(`Saved pages: ${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''}`, `Trang đã lưu: ${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''}`)}</Text>
      {!!item.errorCode && <Text style={{ color: theme.colors.error }}>{importError(item.errorCode, t)}</Text>}
      {item.status !== 'ready' && item.status !== 'processing' && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void resume(item)}>
        {item.documentId ? t('Continue from saved page', 'Tiếp tục từ trang đã lưu') : t('Process this file', 'Xử lý tệp này')}
      </Button>}
    </View>)}
  </View>;
}

type Translate = (...copy: readonly string[]) => string;

function importStatus(item: ImportItem, t: Translate): string {
  switch (item.status) {
    case 'waiting': return t('Waiting for local processing', 'Đang chờ xử lý local');
    case 'processing': return t('Recognizing text', 'Đang nhận dạng chữ');
    case 'ready': return t('Saved on this device', 'Đã lưu trên thiết bị');
    case 'paused': return t('Paused · saved pages are available', 'Tạm dừng · có thể xem các trang đã lưu');
    case 'partial': return t('Partially processed · saved pages are available', 'Xử lý một phần · có thể xem các trang đã lưu');
    case 'cancelled': return t('Stopped · saved pages are kept', 'Đã dừng · giữ các trang đã lưu');
    default: return t('File processing failed', 'Xử lý tệp thất bại');
  }
}

function importError(code: string, t: Translate): string {
  switch (code) {
    case 'RESUME_ONE_FILE': return t('Choose exactly one original file to resume this document.', 'Chọn đúng một tệp gốc để tiếp tục tài liệu này.');
    case 'ATTACHMENTS_INVALID': case 'DUPLICATE_ATTACHMENT': return t('Check file count, sizes and PDF page limits, then choose again.', 'Kiểm tra số tệp, dung lượng và giới hạn trang PDF rồi chọn lại.');
    case 'DISK_FULL': return t('Not enough free storage. Free space before continuing.', 'Không đủ bộ nhớ lưu trữ. Hãy giải phóng dung lượng trước khi tiếp tục.');
    case 'OUT_OF_MEMORY': return t('Not enough working memory. Close other apps before continuing.', 'Không đủ RAM xử lý. Đóng ứng dụng khác trước khi tiếp tục.');
    case 'DEVICE_PAUSED': return t('Processing paused for device conditions or background mode. Continue when the app is open and the device is ready.', 'Tạm dừng do trạng thái thiết bị hoặc app vào nền. Tiếp tục khi mở app và thiết bị sẵn sàng.');
    case 'SOURCE_CHANGED': case 'SOURCE_UNAVAILABLE': return t('The original file is unavailable or has changed. Choose the original file again.', 'Tệp gốc không còn khả dụng hoặc đã thay đổi. Hãy chọn lại tệp gốc.');
    case 'CANCELLED': return t('Processing stopped. Continue explicitly when ready.', 'Đã dừng xử lý. Bấm tiếp tục khi sẵn sàng.');
    default: return t('Could not process this file. Saved pages are kept; check the file before trying again.', 'Không xử lý được tệp. Các trang đã lưu được giữ lại; kiểm tra tệp trước khi thử lại.');
  }
}
