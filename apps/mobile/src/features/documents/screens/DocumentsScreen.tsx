import { useEffect, useRef, useState } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Button, Checkbox, HelperText, Text, TextInput, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DocumentService } from '../services/document-service';
import type { LocalDocument, SelectedContent } from '../types/document.types';
import { DocumentImportPanel, type DocumentImportTools } from '../components/DocumentImportPanel';
import { DocumentRagPanel, type DocumentRagTools, type ReadyDocumentSelection } from '../components/DocumentRagPanel';
import { DeviceStatusBanner } from '../components/DeviceStatusBanner';
import { CloudSubmitPanel, type CloudSubmitTools } from '../components/CloudSubmitPanel';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';

export interface DocumentsScreenProps {
  service: DocumentService;
  onSelectedContent?: (content: SelectedContent) => void;
  importTools?: DocumentImportTools;
  ragTools?: DocumentRagTools;
  onAskDocument?: (selection: ReadyDocumentSelection) => void;
  openPage?: { documentId: string; version: number; page: number } | null;
  /** Stable local reader for heat/battery/storage/connectivity warnings; omitted means no banner. */
  readDeviceStatus?: () => Promise<DeviceStatusSnapshot>;
  /** Enables explicit, reviewed upload of checked pages to the cloud job runtime. */
  cloudTools?: CloudSubmitTools;
}

/** Text import works through the local service; native picker/OCR is a separate integration. */
export function DocumentsScreen({ service, onSelectedContent, importTools, ragTools, onAskDocument, openPage, readDeviceStatus, cloudTools }: DocumentsScreenProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState<{ service: DocumentService; documents: LocalDocument[] } | null>(null);
  const [selection, setSelection] = useState<{ service: DocumentService; id: string; page: number } | null>(null);
  const [draft, setDraft] = useState<{ service: DocumentService; name: string; text: string }>({ service, name: '', text: '' });
  const [editing, setEditing] = useState<{ service: DocumentService; id: string; version: number; revision: number; page: number; text: string } | null>(null);
  const [pageSelection, setPageSelection] = useState<{ service: DocumentService; id: string; version: number; pages: number[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [invalid, setInvalid] = useState<'name' | 'text' | null>(null);
  const alive = useRef(false);
  const lock = useRef(false);
  const loadRevision = useRef(0);
  const generation = useRef(0);
  const current = useRef(service);
  current.current = service;
  const documents = snapshot?.service === service ? snapshot.documents : [];
  const selected = selection?.service === service ? documents.find((document) => document.id === selection.id) : undefined;
  const page = selected?.pages.find((candidate) => candidate.page === selection?.page);
  const input = draft.service === service ? draft : { service, name: '', text: '' };
  const edit = editing?.service === service && editing.id === selected?.id && editing.page === page?.page ? editing : null;
  const savedEdit = selected?.editorDrafts?.find((draft) => draft.page === page?.page);
  const editConflict = !!edit && !busy && (edit.version !== selected?.version || edit.revision !== selected?.revision);
  const editInvalid = !!edit && (edit.text.length > 50_000 || edit.text.includes('\0'));
  const editSaved = !!edit && !!savedEdit && edit.text === savedEdit.text && edit.version === savedEdit.baseVersion;
  const chosenPages = pageSelection?.service === service && pageSelection.id === selected?.id && pageSelection.version === selected?.version
    ? pageSelection.pages : [];

  const load = async () => {
    const revision = ++loadRevision.current;
    const next = await service.list();
    if (alive.current && current.current === service && loadRevision.current === revision) setSnapshot({ service, documents: next });
  };

  useEffect(() => {
    generation.current += 1;
    alive.current = true;
    lock.current = false;
    setBusy(false);
    setError('');
    setNotice('');
    setInvalid(null);
    void load().catch(() => {
      if (alive.current && current.current === service) setError(t('Could not read local documents.', 'Không đọc được tài liệu local.'));
    });
    return () => { generation.current += 1; alive.current = false; loadRevision.current += 1; };
  }, [service]);

  useEffect(() => {
    if (!openPage) return;
    let active = true;
    void (async () => {
      try {
        const document = await service.read(openPage.documentId);
        if (document.version !== openPage.version || !document.pages.some((page) => page.page === openPage.page)) throw new Error('SOURCE_CHANGED');
        if (!active || current.current !== service) return;
        await load();
        if (active && current.current === service) {
          setSelection({ service, id: document.id, page: openPage.page }); setEditing(null);
        }
      } catch {
        if (active && current.current === service) setError(t('This source is unavailable or the document has changed. The old citation was not opened.', 'Nguồn không còn khả dụng hoặc tài liệu đã thay đổi. Không mở trích dẫn cũ.'));
      }
    })();
    return () => { active = false; };
  }, [service, openPage]);

  const run = async (operation: (isCurrent: () => boolean) => Promise<void>) => {
    if (lock.current) return;
    const version = generation.current;
    const isCurrent = () => alive.current && current.current === service && generation.current === version;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(isCurrent); }
    catch {
      if (isCurrent()) setError(t('The operation failed. Your input is kept; check limits or reload the latest version.', 'Thao tác lỗi. Nội dung nhập được giữ lại; kiểm tra giới hạn hoặc tải phiên bản mới nhất.'));
    } finally {
      if (isCurrent()) {
        try { await load(); }
        catch { if (isCurrent()) setError(t('Could not read local documents. Your editor text is kept.', 'Không đọc được tài liệu local. Nội dung đang sửa được giữ lại.')); }
        if (isCurrent()) { lock.current = false; setBusy(false); }
      }
    }
  };

  const importText = async () => {
    if (!input.name.trim() || input.name.length > 200) { setInvalid('name'); return; }
    if (!input.text.trim() || input.text.length > 50_000) { setInvalid('text'); return; }
    const document = await service.importText(input.name, input.text);
    if (alive.current && current.current === service) {
      setSelection({ service, id: document.id, page: 1 });
      setDraft({ service, name: '', text: '' });
    }
  };

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right, paddingBottom: 24 + insets.bottom, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      <Text variant="headlineMedium">{t('Local documents', 'Tài liệu local')}</Text>
      {readDeviceStatus && <DeviceStatusBanner readStatus={readDeviceStatus} />}
      <Text>{t('Paste TXT/Markdown text to preview and edit. Nothing is uploaded automatically.', 'Dán nội dung TXT/Markdown để xem và sửa. Nội dung không tự tải lên cloud.')}</Text>
      {importTools ? <DocumentImportPanel tools={importTools} scope={service}
        resumeDocument={selected && selected.status !== 'ready' && selected.status !== 'processing' ? { documentId: selected.id, version: selected.version, name: selected.name, pagesDone: selected.pages.length, pageCount: selected.pageCount } : null}
        onSettled={() => {
        if (alive.current && current.current === service) void load().catch(() => {
          if (alive.current && current.current === service) setError(t('Could not read local documents.', 'Không đọc được tài liệu local.'));
        });
      }} /> : <Text>{t('Attachments: up to 3 files · 25 MB/file · 50 pages/PDF. Native file import is waiting for integration.', 'Tệp đính kèm: tối đa 3 tệp · 25 MB/tệp · 50 trang/PDF. Nhập tệp native đang chờ tích hợp.')}</Text>}
      {busy && <ActivityIndicator accessibilityLabel={t('Working', 'Đang xử lý')} />}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(load)}>{t('Reload documents', 'Tải lại tài liệu')}</Button>
      </View>}
      {documents.length === 0 && <Text>{t('No local documents yet.', 'Chưa có tài liệu local.')}</Text>}
      {documents.map((document) => <Button key={document.id} contentStyle={{ minHeight: 48 }} mode={document.id === selected?.id ? 'contained-tonal' : 'outlined'} disabled={busy} onPress={() => {
        setSelection({ service, id: document.id, page: document.pages[0]?.page ?? 1 });
        setEditing(null);
      }}>{document.name}</Button>)}
      {selected && <View style={{ padding: 16, gap: 12, borderRadius: 16, backgroundColor: theme.colors.surface }}>
        <Text variant="titleLarge">{selected.name}</Text>
        <Text>{t('Available pages', 'Trang đã có')}: {selected.pages.length}/{selected.pageCount}</Text>
        {!!selected.editorDrafts?.length && <View style={{ gap: 8 }}>
          <Text>{t('Saved corrections are local drafts. They do not change page content until applied.', 'Chỉnh sửa đã lưu là bản nháp local. Chưa thay đổi nội dung trang cho đến khi áp dụng.')}</Text>
          {selected.editorDrafts.map((draft) => <Button key={draft.page} contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => {
            setSelection({ service, id: selected.id, page: draft.page });
            setEditing({ service, id: selected.id, page: draft.page, version: draft.baseVersion, revision: selected.revision, text: draft.text });
          }}>{t(`Resume saved edit on page ${draft.page}`, `Tiếp tục bản nháp trang ${draft.page}`)}</Button>)}
        </View>}
        {selected.status !== 'ready' && <Text accessibilityLiveRegion="polite">{t('Partial or paused document · only available pages can be selected.', 'Tài liệu một phần hoặc tạm dừng · chỉ chọn được trang đã có.')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {selected.pages.map((item) => <Button key={item.page} contentStyle={{ minHeight: 48 }} disabled={busy} mode={item.page === page?.page ? 'contained' : 'outlined'} accessibilityLabel={`${t('Page', 'Trang')} ${item.page}`} onPress={() => {
            setSelection({ service, id: selected.id, page: item.page });
            setEditing(null);
          }}>{item.page}</Button>)}
        </View>
        <Text variant="titleMedium">{t('Select pages to use', 'Chọn trang để sử dụng')}</Text>
        <Text>{t('Only checked pages are used. Selecting pages does not upload them.', 'Chỉ sử dụng các trang đã đánh dấu. Chọn trang không tải nội dung lên.')}</Text>
        {selected.pages.map((item) => <Checkbox.Item key={`select-${item.page}`} style={{ minHeight: 48 }} label={t(`Select page ${item.page}`, `Chọn trang ${item.page}`)}
          status={chosenPages.includes(item.page) ? 'checked' : 'unchecked'} disabled={busy || !!edit || !item.text.trim() || selected.status === 'processing'}
          onPress={() => setPageSelection({ service, id: selected.id, version: selected.version,
            pages: chosenPages.includes(item.page) ? chosenPages.filter((number) => number !== item.page) : [...chosenPages, item.page].sort((a, b) => a - b) })} />)}
        <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || !chosenPages.length || !onSelectedContent} onPress={() => void run(async () => {
          const content = await service.select(selected.id, selected.version, chosenPages);
          if (current.current === service && alive.current) onSelectedContent?.(content);
        })}>{t('Use selected pages', 'Dùng các trang đã chọn')}</Button>
        {ragTools && <DocumentRagPanel documents={service} tools={ragTools} documentId={selected.id} version={selected.version} name={selected.name}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'} onAsk={onAskDocument} />}
        {cloudTools && <CloudSubmitPanel documents={service} tools={cloudTools} documentId={selected.id} version={selected.version}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'} />}
        {page && <>
          {edit ? <TextInput accessibilityLabel={t('Page text', 'Nội dung trang')} mode="outlined" label={t('Page text', 'Nội dung trang')} value={edit.text} multiline error={editInvalid} disabled={busy} onChangeText={(text) => setEditing({ ...edit, text })} /> : <Text selectable>{page.text || t('No text on this page.', 'Trang này chưa có chữ.')}</Text>}
          {edit ? <>
            <HelperText type={editInvalid ? 'error' : 'info'} visible>{editInvalid
              ? t('Use at most 50,000 characters and remove binary characters.', 'Tối đa 50.000 ký tự và không có ký tự nhị phân.') : `${edit.text.length}/50.000`}</HelperText>
            <Text accessibilityLiveRegion="polite">{editSaved
              ? t('Correction draft saved on this device.', 'Bản nháp chỉnh sửa đã lưu trên thiết bị.')
              : t('Unsaved edit. Save a correction draft before closing the editor or app.', 'Chỉnh sửa chưa lưu. Lưu bản nháp trước khi đóng trình sửa hoặc app.')}</Text>
            {editConflict && <View style={{ gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{t('The document or saved drafts have changed. Review the latest page before applying your edit.', 'Tài liệu hoặc bản nháp đã thay đổi. Xem lại trang mới nhất trước khi áp dụng chỉnh sửa.')}</Text>
              <Text variant="labelLarge">{t('Latest saved page', 'Nội dung trang mới nhất')}</Text>
              <Text selectable>{page.text || t('Empty page', 'Trang trống')}</Text>
              <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ ...edit, version: selected.version, revision: selected.revision })}>
                {t('Use my edit with the latest version', 'Dùng chỉnh sửa của tôi với phiên bản mới nhất')}
              </Button>
            </View>}
            <Button contentStyle={{ minHeight: 48 }} disabled={busy || editInvalid || editConflict || editSaved || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              const saved = await service.saveEditorDraft(edit.id, edit.version, edit.page, edit.text, edit.revision);
              if (isCurrent()) { setEditing({ ...edit, revision: saved.revision }); setNotice(t('Correction draft saved locally · page unchanged.', 'Đã lưu bản nháp local · chưa đổi nội dung trang.')); }
            })}>{t('Save correction draft', 'Lưu bản nháp chỉnh sửa')}</Button>
            {savedEdit && (!editSaved || editConflict) && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing({ service, id: selected.id, page: page.page, version: savedEdit.baseVersion, revision: selected.revision, text: savedEdit.text })}>
              {t('Restore saved correction draft', 'Khôi phục bản nháp chỉnh sửa đã lưu')}
            </Button>}
            <Button contentStyle={{ minHeight: 48 }} disabled={busy || editInvalid || editConflict || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              await service.editPage(edit.id, edit.version, edit.page, edit.text, { expectedRevision: edit.revision, consumeEditorDraft: true });
              if (ragTools) await ragTools.service.forget(edit.id);
              if (isCurrent()) { setEditing(null); setNotice(t('Correction applied. The saved draft for this page was removed.', 'Đã áp dụng chỉnh sửa và xóa bản nháp của trang này.')); }
            })}>{t('Save correction', 'Lưu chỉnh sửa')}</Button>
            <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing(null)}>{t('Close editor', 'Đóng trình sửa')}</Button>
          </> : <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ service, id: selected.id, version: savedEdit?.baseVersion ?? selected.version, revision: selected.revision, page: page.page, text: savedEdit?.text ?? page.text })}>{t('Correct page text', 'Sửa nội dung trang')}</Button>}
          {savedEdit && <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
            const next = await service.discardEditorDraft(selected.id, page.page, selected.revision);
            if (isCurrent()) { if (edit) setEditing({ ...edit, revision: next.revision }); setNotice(t('Saved correction draft removed. Page content is unchanged.', 'Đã xóa bản nháp chỉnh sửa. Nội dung trang không đổi.')); }
          })}>{t('Delete saved correction draft', 'Xóa bản nháp chỉnh sửa đã lưu')}</Button>}
          <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || !onSelectedContent || !page.text.trim()} onPress={() => void run(async () => {
            const content = await service.select(selected.id, selected.version, [page.page]);
            if (current.current === service && alive.current) onSelectedContent?.(content);
          })}>{t('Use this page', 'Dùng trang này')}</Button>
        </>}
      </View>}
      <Text variant="titleMedium">{t('Import text', 'Nhập nội dung chữ')}</Text>
      <TextInput mode="outlined" label={t('Document name', 'Tên tài liệu')} placeholder={t('Example: Lecture notes', 'Ví dụ: Ghi chú bài giảng')} value={input.name} error={invalid === 'name'} disabled={busy} onChangeText={(name) => { setDraft({ ...input, name }); setInvalid(null); }} />
      {invalid === 'name' && <HelperText type="error" visible>{t('Enter a name of 1–200 characters.', 'Nhập tên từ 1–200 ký tự.')}</HelperText>}
      <TextInput mode="outlined" label={t('Text content', 'Nội dung chữ')} placeholder={t('Paste text from your document', 'Dán nội dung từ tài liệu')} value={input.text} multiline error={invalid === 'text'} disabled={busy} onChangeText={(text) => { setDraft({ ...input, text }); setInvalid(null); }} />
      <HelperText type={invalid === 'text' ? 'error' : 'info'} visible>{invalid === 'text' ? t('Enter 1–50,000 characters.', 'Nhập từ 1–50.000 ký tự.') : `${input.text.length}/50.000`}</HelperText>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(importText)}>{t('Save on device', 'Lưu trên thiết bị')}</Button>
    </ScrollView>
  </KeyboardAvoidingView>;
}
