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
  const [deletion, setDeletion] = useState<{ service: DocumentService; id: string; revision: number } | null>(null);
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
    ? pageSelection.pages : selected?.savedPageSelection?.version === selected?.version ? selected?.savedPageSelection?.pages ?? [] : [];
  const selectionSaved = JSON.stringify(chosenPages) === JSON.stringify(selected?.savedPageSelection?.pages ?? []);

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
    setDeletion(null);
    void load().catch(() => {
      if (alive.current && current.current === service) setError(t('Could not load documents.', 'Không tải được tài liệu.'));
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
        if (active && current.current === service) setError(t('Source unavailable or document changed.', 'Nguồn không còn hoặc tài liệu đã đổi.'));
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
      if (isCurrent()) setError(t('Failed. Your input is kept.', 'Thao tác lỗi. Nội dung nhập vẫn được giữ.'));
    } finally {
      if (isCurrent()) {
        try { await load(); }
        catch { if (isCurrent()) setError(t('Could not load documents. Your edits are kept.', 'Không tải được tài liệu. Nội dung đang sửa vẫn được giữ.')); }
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
      <Text variant="headlineMedium">{t('Documents', 'Tài liệu')}</Text>
      {readDeviceStatus && <DeviceStatusBanner readStatus={readDeviceStatus} />}
      {importTools ? <DocumentImportPanel tools={importTools} scope={service}
        resumeDocument={selected && selected.status !== 'ready' && selected.status !== 'processing' ? { documentId: selected.id, version: selected.version, name: selected.name, pagesDone: selected.pages.length, pageCount: selected.pageCount } : null}
        onSettled={() => {
        if (alive.current && current.current === service) void load().catch(() => {
          if (alive.current && current.current === service) setError(t('Could not load documents.', 'Không tải được tài liệu.'));
        });
      }} /> : <Text>{t('File import is not available yet.', 'Chưa hỗ trợ nhập tệp.')}</Text>}
      {busy && <ActivityIndicator accessibilityLabel={t('Working', 'Đang xử lý')} />}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(load)}>{t('Reload', 'Tải lại')}</Button>
      </View>}
      {documents.length === 0 && <Text>{t('No documents yet.', 'Chưa có tài liệu.')}</Text>}
      {documents.map((document) => <Button key={document.id} contentStyle={{ minHeight: 48 }} mode={document.id === selected?.id ? 'contained-tonal' : 'outlined'} disabled={busy} onPress={() => {
        setDeletion(null);
        setSelection({ service, id: document.id, page: document.pages[0]?.page ?? 1 });
        setEditing(null);
      }}>{document.name}</Button>)}
      {selected && <View style={{ padding: 16, gap: 12, borderRadius: 16, backgroundColor: theme.colors.surface }}>
        <Text variant="titleLarge">{selected.name}</Text>
        {deletion?.service === service && deletion.id === selected.id && deletion.revision === selected.revision ? <View style={{ gap: 8 }}>
          <Text>{t('Delete this document and its drafts from this device?', 'Xóa tài liệu và bản nháp khỏi máy này?')}</Text>
          <Button textColor={theme.colors.error} contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
            const latest = await service.read(selected.id);
            if (!isCurrent() || latest.revision !== deletion.revision || latest.status === 'processing') return;
            if (ragTools && await ragTools.service.forget(selected.id) === 'cleanup_pending') {
              if (isCurrent()) setError(t('Index cleanup pending. Document kept; confirm again to retry.', 'Chưa dọn xong chỉ mục, tài liệu vẫn giữ. Xác nhận lại để thử tiếp.'));
              return;
            }
            if (!isCurrent()) return;
            await service.delete(selected.id);
            if (isCurrent()) {
              setSelection(null); setEditing(null); setPageSelection(null); setDeletion(null);
              setNotice(t('Document deleted.', 'Đã xóa tài liệu.'));
            }
          })}>{t('Confirm delete', 'Xác nhận xóa')}</Button>
          <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setDeletion(null)}>{t('Keep', 'Giữ lại')}</Button>
        </View> : <Button textColor={theme.colors.error} contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || selected.status === 'processing'} onPress={() => setDeletion({ service, id: selected.id, revision: selected.revision })}>
          {t('Delete document', 'Xóa tài liệu')}
        </Button>}
        <Text>{t('Pages', 'Số trang')}: {selected.pages.length}/{selected.pageCount}</Text>
        {!!selected.editorDrafts?.length && <View style={{ gap: 8 }}>
          <Text>{t('Drafts not applied yet', 'Nháp chưa áp dụng')}</Text>
          {selected.editorDrafts.map((draft) => <Button key={draft.page} contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => {
            setSelection({ service, id: selected.id, page: draft.page });
            setEditing({ service, id: selected.id, page: draft.page, version: draft.baseVersion, revision: selected.revision, text: draft.text });
          }}>{t(`Resume saved edit on page ${draft.page}`, `Tiếp tục bản nháp trang ${draft.page}`)}</Button>)}
        </View>}
        {selected.status !== 'ready' && <Text accessibilityLiveRegion="polite">{t('Partial document · only processed pages.', 'Tài liệu chưa đủ trang · chỉ chọn trang đã có.')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {selected.pages.map((item) => <Button key={item.page} contentStyle={{ minHeight: 48 }} disabled={busy} mode={item.page === page?.page ? 'contained' : 'outlined'} accessibilityLabel={`${t('Page', 'Trang')} ${item.page}`} onPress={() => {
            setSelection({ service, id: selected.id, page: item.page });
            setEditing(null);
          }}>{item.page}</Button>)}
        </View>
        <Text variant="titleMedium">{t('Choose pages', 'Chọn trang')}</Text>
        {selected.pages.map((item) => <Checkbox.Item key={`select-${item.page}`} style={{ minHeight: 48 }} label={t(`Select page ${item.page}`, `Chọn trang ${item.page}`)}
          status={chosenPages.includes(item.page) ? 'checked' : 'unchecked'} disabled={busy || !!edit || !item.text.trim() || selected.status === 'processing'}
          onPress={() => setPageSelection({ service, id: selected.id, version: selected.version,
            pages: chosenPages.includes(item.page) ? chosenPages.filter((number) => number !== item.page) : [...chosenPages, item.page].sort((a, b) => a - b) })} />)}
        <Text accessibilityLiveRegion="polite">{selectionSaved
          ? chosenPages.length ? t('Selection saved.', 'Đã lưu lựa chọn.') : t('No pages selected.', 'Chưa chọn trang nào.')
          : t('Selection not saved.', 'Chưa lưu lựa chọn.')}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || selectionSaved || selected.status === 'processing'} onPress={() => void run(async () => {
          await service.savePageSelection(selected.id, selected.version, chosenPages, selected.revision);
        })}>{t('Save selection', 'Lưu lựa chọn')}</Button>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || !chosenPages.length || !onSelectedContent} onPress={() => void run(async () => {
          const content = await service.select(selected.id, selected.version, chosenPages);
          if (current.current === service && alive.current) onSelectedContent?.(content);
        })}>{t('Use selected pages', 'Dùng trang đã chọn')}</Button>
        {ragTools && <DocumentRagPanel documents={service} tools={ragTools} documentId={selected.id} version={selected.version} name={selected.name}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'} onAsk={onAskDocument} />}
        {cloudTools && <CloudSubmitPanel documents={service} tools={cloudTools} documentId={selected.id} version={selected.version}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'} />}
        {page && <>
          {edit ? <TextInput accessibilityLabel={t('Page text', 'Nội dung trang')} mode="outlined" label={t('Page text', 'Nội dung trang')} value={edit.text} multiline error={editInvalid} disabled={busy} onChangeText={(text) => setEditing({ ...edit, text })} /> : <Text selectable>{page.text || t('No text.', 'Trang trống.')}</Text>}
          {edit ? <>
            <HelperText type={editInvalid ? 'error' : 'info'} visible>{editInvalid
              ? t('Max 50,000 characters, no binary characters.', 'Tối đa 50.000 ký tự, không ký tự nhị phân.') : t(`${edit.text.length}/50,000`, `${edit.text.length}/50.000`)}</HelperText>
            <Text accessibilityLiveRegion="polite">{editSaved
              ? t('Draft saved.', 'Đã lưu nháp.')
              : t('Draft not saved.', 'Nháp chưa lưu.')}</Text>
            {editConflict && <View style={{ gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{t('The document changed. Review the latest page first.', 'Tài liệu đã thay đổi. Xem trang mới nhất trước.')}</Text>
              <Text variant="labelLarge">{t('Latest page', 'Trang mới nhất')}</Text>
              <Text selectable>{page.text || t('Empty page', 'Trang trống')}</Text>
              <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ ...edit, version: selected.version, revision: selected.revision })}>
                {t('Keep my edit', 'Giữ bản của tôi')}
              </Button>
            </View>}
            <Button contentStyle={{ minHeight: 48 }} disabled={busy || editInvalid || editConflict || editSaved || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              const saved = await service.saveEditorDraft(edit.id, edit.version, edit.page, edit.text, edit.revision);
              if (isCurrent()) { setEditing({ ...edit, revision: saved.revision }); setNotice(t('Draft saved · page unchanged.', 'Đã lưu nháp · trang chưa đổi.')); }
            })}>{t('Save draft', 'Lưu nháp')}</Button>
            {savedEdit && (!editSaved || editConflict) && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing({ service, id: selected.id, page: page.page, version: savedEdit.baseVersion, revision: selected.revision, text: savedEdit.text })}>
              {t('Restore draft', 'Khôi phục nháp')}
            </Button>}
            <Button contentStyle={{ minHeight: 48 }} disabled={busy || editInvalid || editConflict || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              await service.editPage(edit.id, edit.version, edit.page, edit.text, { expectedRevision: edit.revision, consumeEditorDraft: true });
              if (ragTools) await ragTools.service.forget(edit.id);
              if (isCurrent()) { setEditing(null); setNotice(t('Edit applied.', 'Đã áp dụng chỉnh sửa.')); }
            })}>{t('Apply edit', 'Áp dụng')}</Button>
            <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing(null)}>{t('Close', 'Đóng')}</Button>
          </> : <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ service, id: selected.id, version: savedEdit?.baseVersion ?? selected.version, revision: selected.revision, page: page.page, text: savedEdit?.text ?? page.text })}>{t('Edit page', 'Sửa trang')}</Button>}
          {savedEdit && <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
            const next = await service.discardEditorDraft(selected.id, page.page, selected.revision);
            if (isCurrent()) { if (edit) setEditing({ ...edit, revision: next.revision }); setNotice(t('Draft deleted.', 'Đã xóa nháp.')); }
          })}>{t('Delete draft', 'Xóa nháp')}</Button>}
          <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || !onSelectedContent || !page.text.trim()} onPress={() => void run(async () => {
            const content = await service.select(selected.id, selected.version, [page.page]);
            if (current.current === service && alive.current) onSelectedContent?.(content);
          })}>{t('Use this page', 'Dùng trang này')}</Button>
        </>}
      </View>}
      <Text variant="titleMedium">{t('Paste text', 'Dán văn bản')}</Text>
      <TextInput mode="outlined" label={t('Document name', 'Tên tài liệu')} placeholder={t('Example: Lecture notes', 'Ví dụ: Ghi chú bài giảng')} value={input.name} error={invalid === 'name'} disabled={busy} onChangeText={(name) => { setDraft({ ...input, name }); setInvalid(null); }} />
      {invalid === 'name' && <HelperText type="error" visible>{t('Enter a name of 1–200 characters.', 'Nhập tên từ 1–200 ký tự.')}</HelperText>}
      <TextInput mode="outlined" label={t('Text content', 'Nội dung chữ')} placeholder={t('Paste text here', 'Dán nội dung')} value={input.text} multiline error={invalid === 'text'} disabled={busy} onChangeText={(text) => { setDraft({ ...input, text }); setInvalid(null); }} />
      <HelperText type={invalid === 'text' ? 'error' : 'info'} visible>{invalid === 'text' ? t('Enter 1–50,000 characters.', 'Nhập từ 1–50.000 ký tự.') : t(`${input.text.length}/50,000`, `${input.text.length}/50.000`)}</HelperText>
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(importText)}>{t('Save', 'Lưu')}</Button>
    </ScrollView>
  </KeyboardAvoidingView>;
}
