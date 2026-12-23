import { surfaceDepth } from '../../../shared/components/surface-depth';
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { View } from 'react-native';
import { IconButton, ProgressBar, Text, useTheme } from 'react-native-paper';
import { Button } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { DocumentError } from '../types/document.types';
import { importRecovery, type DocumentImportController, type ImportItem, type PickedFile } from '../services/document-import-controller';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';
import { DeviceStatusBanner } from './DeviceStatusBanner';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { DocumentFileIcon } from './DocumentFileIcon';
import { DocumentProcessingIndicator } from './DocumentProcessingIndicator';

export type ImportFile = Omit<PickedFile, 'kind'> & { kind: PickedFile['kind'] | 'docx' | 'markdown' | 'text' };

export interface DocumentImportTools {
  /** System picker only; cancellation returns []. Never uploads files. */
  pickFiles(single?: boolean): Promise<ImportFile[]>;
  readText?(file: ImportFile): Promise<string>;
  releaseFile?(uri: string): Promise<void>;
  /** A controller bound to the current owner, local storage and native source. */
  createController(onChange: (items: ImportItem[]) => void): Pick<DocumentImportController, 'importAll' | 'resume' | 'cancel'>;
}

export interface DocumentImportPanelProps {
  tools: DocumentImportTools;
  /** Changes with the owning DocumentService/session, invalidating picker callbacks. */
  scope: object;
  onSettled(): void;
  onImported?(documentId: string): void;
  /** Saved, non-running document selected from local history after recovery/restart. */
  resumeDocument?: { documentId: string; version: number; name: string; pagesDone: number; pageCount: number } | null;
  saveText?(file: ImportFile, text: string): Promise<void>;
  pickerRef?: Ref<{ open(): void; resume(): void }>;
  /** Shared from another app: opens the review dialog. Never processed before the user confirms. */
  sharedFiles?: ImportFile[] | null;
  onSharedFilesOpened?(): void;
  /** Local device reading: one-line warning while processing, and the cool-down check for a heat pause. */
  readDeviceStatus?(): Promise<DeviceStatusSnapshot>;
  /** How often a heat-paused file re-checks whether the device cooled down. */
  deviceCheckMs?: number;
}

const HOT = new Set(['severe', 'critical', 'emergency', 'shutdown']);

/** Foreground local extraction. Resumption is explicit and keeps original file/checkpoint IDs. */
export function DocumentImportPanel({ tools, scope, onSettled, onImported, resumeDocument, pickerRef, saveText, sharedFiles, onSharedFilesOpened, readDeviceStatus, deviceCheckMs = 15_000 }: DocumentImportPanelProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const [items, setItems] = useState<ImportItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState('');
  /** One picked file, or up to three shared ones. */
  const [selection, setSelectionState] = useState<ImportFile[]>([]);
  const selected = useRef<ImportFile[]>([]);
  const setSelection = (next: ImportFile[]) => { selected.current = next; setSelectionState(next); };
  const selecting = useRef(false);
  const generation = useRef(0);
  const lock = useRef(false);
  const stopRequested = useRef(false);
  const files = useRef<PickedFile[]>([]);
  const controller = useRef<ReturnType<DocumentImportTools['createController']> | null>(null);
  const settled = useRef(onSettled);
  settled.current = onSettled;
  const resumeTarget = useRef(resumeDocument);
  resumeTarget.current = resumeDocument;
  /** null = unknown. Only a fresh reading below the pause level re-enables Continue after a heat pause. */
  const [cooled, setCooled] = useState<boolean | null>(null);
  const hotPause = items.some((item) => item.errorCode === 'DEVICE_HOT' && item.status !== 'ready' && item.status !== 'processing');
  useEffect(() => {
    if (!hotPause || !readDeviceStatus) { setCooled(null); return; }
    let mounted = true;
    setCooled(false);
    const check = async () => {
      try {
        const reading = await readDeviceStatus();
        if (mounted) setCooled(reading.state.thermal !== null && !HOT.has(reading.state.thermal));
      } catch { if (mounted) setCooled(false); }
    };
    void check();
    const timer = setInterval(() => { void check(); }, deviceCheckMs);
    return () => { mounted = false; clearInterval(timer); };
  }, [hotPause, readDeviceStatus, deviceCheckMs]);

  useEffect(() => {
    const version = ++generation.current;
    files.current = [];
    lock.current = false;
    selecting.current = false;
    setSelection([]);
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

  const release = (batch: ImportFile[]) => {
    for (const file of batch) void tools.releaseFile?.(file.uri).catch(() => undefined);
  };
  // Declared after the scope reset above, so a share that arrives with a new session is kept.
  useEffect(() => {
    if (!sharedFiles?.length || busy || lock.current) return;
    release(selected.current);
    setSelection(sharedFiles); setError('');
    onSharedFilesOpened?.();
  }, [sharedFiles, busy, tools, scope]);
  const reviewFiles = async () => {
    if (selecting.current || lock.current) return;
    const version = generation.current;
    selecting.current = true;
    setError('');
    try {
      const picked = await tools.pickFiles(true);
      if (generation.current !== version) { release(picked); return; }
      if (!picked.length) return;
      if (picked.length !== 1) {
        release(picked);
        setError(t('Choose one file at a time.', 'Chọn một tệp mỗi lần.'));
        return;
      }
      release(selected.current);
      setSelection([picked[0]]);
    } catch (cause) {
      if (generation.current === version) setError(importError(cause instanceof DocumentError ? cause.code : '', t));
    } finally { if (generation.current === version) selecting.current = false; }
  };
  const closeSelection = () => {
    if (selecting.current || lock.current) return;
    release(selected.current);
    setSelection([]); setError('');
  };
  const removeSelected = (file: ImportFile) => {
    if (selection.length < 2) { closeSelection(); return; }
    if (selecting.current || lock.current) return;
    release([file]);
    setSelection(selection.filter(item => item.id !== file.id)); setError('');
  };
  const processSelection = () => {
    if (!selection.length || selecting.current || lock.current) return;
    const batch = selection, file = batch[0];
    const media = batch.filter((item): item is PickedFile => item.kind === 'image' || item.kind === 'pdf');
    void execute(async (active, version) => {
      setItems(batch.map(item => ({ fileId: item.id, name: item.name, status: 'waiting' as const, pagesDone: 0 })));
      try {
        if (media.length === batch.length) {
          const completed = await active.importAll(media);
          if (generation.current !== version) return;
          release(files.current);
          const ready = completed.filter(item => item.status === 'ready');
          files.current = media.filter(item => !ready.some(done => done.fileId === item.id));
          release(media.filter(item => !files.current.includes(item)));
          for (const item of ready) if (item.documentId) onImported?.(item.documentId);
        } else {
          if (batch.length !== 1 || !tools.readText || !saveText) throw new DocumentError('UNSUPPORTED_TYPE');
          const content = await tools.readText(file);
          if (generation.current !== version) return;
          await saveText(file, content);
          if (generation.current !== version) return;
          release([file]);
          setItems([]);
        }
        setSelection([]);
      } catch (cause) {
        if (generation.current === version) setItems([]);
        throw cause;
      }
    });
  };
  const pick = () => execute(async (active, version) => {
    const picked = (await tools.pickFiles()).filter((file): file is PickedFile => file.kind === 'pdf' || file.kind === 'image');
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

  /** Re-pick the original file for an item whose source is no longer readable; the processor re-checks its bytes. */
  const chooseAgain = (item: ImportItem) => execute(async (active, version) => {
    const picked = (await tools.pickFiles(true)).filter((file): file is PickedFile => file.kind === 'pdf' || file.kind === 'image');
    if (generation.current !== version || stopRequested.current || picked.length === 0) return;
    if (picked.length !== 1) throw new DocumentError('RESUME_ONE_FILE');
    const file = { ...picked[0], id: item.fileId };
    files.current = [...files.current.filter((candidate) => candidate.id !== item.fileId), file];
    if (item.documentId) await active.resume(file, item.documentId);
    else await active.importAll([file]);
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
    const picked = (await tools.pickFiles()).filter((file): file is PickedFile => file.kind === 'pdf' || file.kind === 'image');
    if (generation.current !== version || stopRequested.current || picked.length === 0 ||
      resumeTarget.current?.documentId !== target.documentId || resumeTarget.current.version !== target.version) return;
    if (picked.length !== 1) throw new DocumentError('RESUME_ONE_FILE');
    files.current = picked.map((file) => ({ ...file }));
    setItems([{ fileId: files.current[0].id, name: target.name, status: 'waiting', documentId: target.documentId, pagesDone: target.pagesDone, pageCount: target.pageCount }]);
    // The processor re-inspects bytes, checksum, kind and page count against the saved record.
    await active.resume(files.current[0], target.documentId);
  });

  /** Only actions that can help: none for permanent file problems, a cool-down gate for heat. */
  const recoveryAction = (item: ImportItem) => {
    const recovery = item.errorCode ? importRecovery(item.errorCode) : item.status === 'waiting' ? 'continue' : 'retry';
    if (recovery === 'none') return null;
    if (recovery === 'choose-again') return <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void chooseAgain(item)}>
      {t('Choose file again', 'Chọn lại tệp')}</Button>;
    if (recovery === 'cool-down' && readDeviceStatus && cooled !== true) return <Button contentStyle={{ minHeight: 48 }} disabled>
      {t('Continue after cooling down', 'Tiếp tục khi máy mát')}</Button>;
    return <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void resume(item)}>
      {recovery === 'retry' ? t('Try again', 'Thử lại') : item.documentId ? t('Continue', 'Tiếp tục') : t('Process', 'Xử lý')}
    </Button>;
  };

  useImperativeHandle(pickerRef, () => ({ open: () => void reviewFiles(), resume: () => void resumeSaved() }));
  const activeItems = items.filter(item => item.status !== 'ready');
  const showProgress = !!pickerRef && busy && (selection.length > 0 || items.length > 0);
  const progressItems = items.length ? items : [];
  const count = progressItems.length;
  const currentItem = progressItems.find(item => item.status === 'processing') ?? progressItems[0];
  const progress = count ? progressItems.reduce((total, item) => total + (item.status === 'ready' ? 1 : item.pagesDone / (item.pageCount || 1)), 0) / count : 0;
  if (pickerRef && !selection.length && !busy && !error && !activeItems.length) return null;

  return <View style={{ gap: 12 }}>
    {!pickerRef && <>
    <Text variant="bodyMedium">{t('PDF or images. Up to 3 files, 25 MB and 50 PDF pages per file.', 'PDF hoặc ảnh. Tối đa 3 tệp, 25 MB và 50 trang PDF mỗi tệp.')}</Text>
    <Button mode="contained-tonal" contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void pick()}>
      {t('Choose files', 'Chọn tệp')}
    </Button>
    {resumeDocument && <View style={{ gap: 8 }}>
      <Text>{t(`Continue “${resumeDocument.name}”: choose the original file.`, `Tiếp tục “${resumeDocument.name}”: chọn lại tệp gốc.`)}</Text>
      <Button contentStyle={{ minHeight: 48 }} disabled={busy || !controller.current} onPress={() => void resumeSaved()}>
        {t('Choose original file', 'Chọn tệp gốc')}
      </Button>
    </View>}
    </>}
    {pickerRef && <KeyboardSafeDialog visible={selection.length > 0 || showProgress} busy={busy}
      onClose={closeSelection} actionsLayout="row"
      actions={showProgress ? null : <>
        <Button onPress={closeSelection}>{t('Cancel', 'Hủy')}</Button>
        <Button mode="contained" disabled={!selection.length} onPress={processSelection}>{t('Confirm and process', 'Xác nhận xử lý')}</Button>
      </>}>
      <Text accessibilityRole="header" variant="titleLarge">{showProgress ? t('Processing file', 'Đang xử lý tệp') : selection.length > 1 ? t('Selected files', 'Các tệp đã chọn') : t('Selected file', 'Tệp đã chọn')}</Text>
      {showProgress ? <>
        <View style={{ ...surfaceDepth(theme.dark, 'field'), borderRadius: 24, padding: 16, gap: 16, backgroundColor: theme.colors.surface }}>
          <View style={{ alignItems: 'center' }}>
            <DocumentProcessingIndicator label={t('Processing file', 'Đang xử lý tệp')} />
          </View>
          <Text variant="titleSmall">{currentItem?.name ?? selection[0]?.name}</Text>
          {readDeviceStatus && <DeviceStatusBanner readStatus={readDeviceStatus} active={busy} />}
          <ProgressBar indeterminate={!progressItems.some(item => item.pageCount)} progress={progress}
            style={{ height: 8, borderRadius: 4 }}
            accessibilityRole="progressbar" accessibilityLabel={t('File processing progress', 'Tiến độ xử lý tệp')}
            accessibilityValue={progressItems.some(item => item.pageCount) ? { min: 0, max: 100, now: Math.floor(progress * 100) } : undefined} />
          {!!currentItem?.pageCount && <Text variant="bodySmall" accessibilityLiveRegion="polite" style={{ color: theme.colors.onSurfaceVariant }}>
            {t(`Pages processed: ${currentItem.pagesDone}/${currentItem.pageCount}`, `Trang đã xử lý: ${currentItem.pagesDone}/${currentItem.pageCount}`)}</Text>}
        </View>
      </> : <>
        {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
        {selection.map(file => <View key={file.id} style={{ ...surfaceDepth(theme.dark, 'card'), paddingLeft: 12, flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
          <DocumentFileIcon kind={file.kind} />
          <Text variant="titleSmall" style={{ flex: 1 }} numberOfLines={2}>{file.name}</Text>
          <IconButton icon="close" style={{ width: 48, height: 48, margin: 0 }}
            accessibilityLabel={t(`Remove ${file.name}`, `Bỏ ${file.name}`)} onPress={() => removeSelected(file)} />
        </View>)}
        {selection.length < 2 && <Button icon="file-upload-outline" contentStyle={{ minHeight: 48 }}
          style={{ borderWidth: 1, borderStyle: 'dashed', borderColor: theme.colors.outline, borderRadius: 12 }}
          onPress={() => void reviewFiles()}>{t('Replace', 'Thay tệp')}</Button>}
      </>}
    </KeyboardSafeDialog>}
    {readDeviceStatus && !pickerRef && <DeviceStatusBanner readStatus={readDeviceStatus} active={busy} />}
    {!pickerRef && busy && <DocumentProcessingIndicator label={t('Processing files', 'Đang xử lý tệp')} />}
    {!pickerRef && busy && <Button contentStyle={{ minHeight: 48 }} disabled={stopping} onPress={() => {
      stopRequested.current = true; setStopping(true); controller.current?.cancel();
    }}>{t('Stop after this page', 'Dừng sau trang này')}</Button>}
    {!pickerRef && stopping && <Text accessibilityLiveRegion="polite">{t('Stopping. Saved pages are kept.', 'Đang dừng. Các trang đã lưu vẫn được giữ.')}</Text>}
    {!!error && !selection.length && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
    {(!pickerRef ? items : busy ? [] : activeItems).map((item) => <View key={item.fileId} style={{ ...surfaceDepth(theme.dark, 'card'), padding: 12, gap: 8, borderRadius: 12, backgroundColor: theme.colors.surface }}>
      <Text variant="titleSmall" numberOfLines={2}>{item.name}</Text>
      <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.onSurfaceVariant }}>
        <Text style={{ color: theme.colors.onSurface }}>{importStatus(item, t)}</Text>{item.pagesDone > 0
          ? <Text>{` · ${t(`${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''} pages`, `${item.pagesDone}${item.pageCount ? `/${item.pageCount}` : ''} trang`)}`}</Text> : null}
      </Text>
      {item.status === 'processing' && !!item.pageCount && <ProgressBar progress={Math.min(1, item.pagesDone / item.pageCount)}
        accessibilityRole="progressbar" accessibilityLabel={item.name}
        accessibilityValue={{ min: 0, max: item.pageCount, now: Math.min(item.pagesDone, item.pageCount) }} />}
      {!!item.errorCode && item.status !== 'ready' && <Text style={{ color: importRecovery(item.errorCode) === 'continue' ? theme.colors.onSurfaceVariant : theme.colors.error }}>
        {importError(item.errorCode, t)}</Text>}
      {item.status !== 'ready' && item.status !== 'processing' && recoveryAction(item)}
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

/** User-facing copy for import failures. Exported so every native code can be checked in both languages. */
export function importError(code: string, t: Translate): string {
  switch (code) {
    case 'RESUME_ONE_FILE': return t('Choose only the original file.', 'Chỉ chọn đúng tệp gốc.');
    case 'ATTACHMENTS_INVALID': case 'DUPLICATE_ATTACHMENT': return t('Check file count, size and page limits.', 'Kiểm tra số tệp, dung lượng và số trang.');
    // Type is detected from the file's bytes, so a renamed file (fake extension) lands here too.
    case 'UNSUPPORTED_TYPE': return t('This file type is not supported. Lens checks the real content, not only the file name. Use a PDF, DOCX, MD, TXT or image.', 'Không hỗ trợ loại tệp này. Lens kiểm nội dung thật, không chỉ đuôi tên tệp. Hãy dùng PDF, DOCX, MD, TXT hoặc ảnh.');
    case 'EMPTY_FILE': return t('The file is empty.', 'Tệp trống.');
    case 'PDF_INVALID': return t('The PDF is damaged or incomplete. Export it again and retry.', 'PDF bị hỏng hoặc không đầy đủ. Hãy xuất lại tệp rồi thử lại.');
    case 'IMAGE_INVALID': return t('The image is damaged or cannot be read.', 'Ảnh bị hỏng hoặc không đọc được.');
    case 'PDF_LOCKED': return t('The PDF is password protected. Remove the password first.', 'PDF có mật khẩu. Hãy gỡ mật khẩu trước.');
    case 'FILE_TOO_LARGE': return t('File is larger than 25 MB. Choose a smaller file.', 'Tệp lớn hơn 25 MB. Hãy chọn tệp nhỏ hơn.');
    case 'IMAGE_TOO_LARGE': return t('Image resolution is too large to process safely. Use a smaller image.', 'Ảnh có độ phân giải quá lớn để xử lý an toàn. Hãy dùng ảnh nhỏ hơn.');
    case 'INVALID_PAGE_COUNT': return t('PDF must have 1–50 pages.', 'PDF phải có từ 1 đến 50 trang.');
    case 'PERMISSION_DENIED': case 'SOURCE_UNREADABLE': case 'INVALID_URI': return t('Lens cannot read this file. Choose it again from the file picker.', 'Lens không đọc được tệp này. Hãy chọn lại từ trình chọn tệp.');
    case 'OCR_TIMEOUT': case 'OCR_FAILED': return t('Text recognition failed on this page. Saved pages are kept.', 'Nhận dạng chữ trang này bị lỗi. Trang đã lưu vẫn giữ.');
    case 'NATIVE_UNAVAILABLE': return t('File processing is not available in this app build.', 'Bản app này chưa hỗ trợ xử lý tệp.');
    case 'TEXT_TOO_LONG': return t('Text exceeds 50,000 characters.', 'Văn bản vượt quá 50.000 ký tự.');
    case 'DISK_FULL': return t('Not enough storage.', 'Không đủ bộ nhớ.');
    case 'OUT_OF_MEMORY': return t('Not enough RAM. Close other apps.', 'Thiếu RAM. Hãy đóng bớt ứng dụng.');
    case 'DEVICE_HOT': return t('Device is too hot. Processing paused to protect it; continue after it cools down.', 'Máy đang quá nóng. Đã tạm dừng để bảo vệ máy; tiếp tục khi máy mát.');
    case 'APP_BACKGROUND': return t('Paused while Lens was in the background. Saved pages are kept.', 'Đã tạm dừng khi Lens chạy nền. Trang đã lưu vẫn giữ.');
    case 'DEVICE_PAUSED': return t('Paused. Saved pages are kept; continue when ready.', 'Đã tạm dừng. Trang đã lưu vẫn giữ; tiếp tục khi sẵn sàng.');
    case 'SOURCE_CHANGED': case 'SOURCE_UNAVAILABLE': return t('Original file changed or missing. Choose it again.', 'Tệp gốc đã đổi hoặc mất, hãy chọn lại.');
    case 'CANCELLED': return t('Stopped. Tap continue when ready.', 'Đã dừng. Bấm tiếp tục khi sẵn sàng.');
    default: return t('Could not process this file. Saved pages are kept.', 'Không xử lý được tệp. Trang đã lưu vẫn giữ.');
  }
}
