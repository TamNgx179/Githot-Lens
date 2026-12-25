import { DocumentsEmpty } from '../components/DocumentsEmpty';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, KeyboardAvoidingView, Platform, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Checkbox, HelperText, Icon, IconButton, ProgressBar, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import { FeedbackBoundary, useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { ListLoading } from '../../../shared/components/ListLoading';
import { DocumentProcessingIndicator } from '../components/DocumentProcessingIndicator';
import type { DocumentService } from '../services/document-service';
import type { LocalDocument, SelectedContent } from '../types/document.types';
import { DocumentImportPanel, type DocumentImportTools, type ImportFile } from '../components/DocumentImportPanel';
import { DocumentRagPanel, type DocumentRagTools, type ReadyDocumentSelection } from '../components/DocumentRagPanel';
import { CloudSubmitPanel, type CloudSubmitTools } from '../components/CloudSubmitPanel';
import type { DeviceStatusSnapshot } from '../services/device-state-reader';

export interface DocumentsScreenProps {
  service: DocumentService;
  onCreateFromDocument?: (content: SelectedContent) => void;
  onSelectedContent?: (content: SelectedContent) => void;
  importTools?: DocumentImportTools;
  chatFileRequest?: string;
  /** Private copies shared from another app, waiting for the user's review. */
  sharedFiles?: ImportFile[] | null;
  onSharedFilesOpened?: () => void;
  ragTools?: DocumentRagTools;
  onAskDocument?: (selection: ReadyDocumentSelection) => void;
  openPage?: { documentId: string; version: number; page: number } | null;
  /** Stable local reader for heat/battery/storage/connectivity warnings; omitted means no banner. */
  readDeviceStatus?: () => Promise<DeviceStatusSnapshot>;
  /** Enables explicit, reviewed upload of checked pages to the cloud job runtime. */
  cloudTools?: CloudSubmitTools;
  cloudOverview?: (renderCompleted: (excluded: ReadonlySet<string>) => ReactNode,
    hasCompleted: boolean, openDocument: (id: string, action?: 'view' | 'use' | 'delete') => void) => ReactNode;
  inlineLibrary?: boolean;
  isFocused?: () => boolean;
  uploadingCalendarDocumentId?: string;
}

/** Text import works through the local service; native picker/OCR is a separate integration. */
export function DocumentsScreen(props: DocumentsScreenProps) {
  return <FeedbackBoundary><DocumentsContent {...props} /></FeedbackBoundary>;
}

function DocumentsContent({ service, onSelectedContent, onCreateFromDocument, importTools, chatFileRequest, sharedFiles, onSharedFilesOpened, ragTools, onAskDocument, openPage, readDeviceStatus, cloudTools, cloudOverview, inlineLibrary = false, isFocused, uploadingCalendarDocumentId }: DocumentsScreenProps) {
  const { t } = usePreferences();
  const feedback = useFeedback();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [screen, setScreen] = useState<'library' | 'reader'>('library');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [fileAccess, setFileAccess] = useState<'choose' | 'resume' | null>(null);
  const consumedChatFileRequest = useRef<string | undefined>(undefined);
  const picker = useRef<{ open(): void; resume(): void }>(null);
  const [expandedFile, setExpandedFile] = useState<string | null>(null);
  const [showAllDocuments, setShowAllDocuments] = useState(false);
  const [documentTask, setDocumentTask] = useState<'chat' | 'calendar' | null>(null);
  const [showPageChoices, setShowPageChoices] = useState(false);
  const editBuffer = useRef(new Map<number, string>());
  const [readerTab, setReaderTab] = useState<'read' | 'use'>('read');
  const [showOptions, setShowOptions] = useState(false);
  const scroll = useRef<ScrollView>(null);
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
  const deletingDocument = deletion?.service === service ? documents.find(item => item.id === deletion.id) : undefined;
  const selected = selection?.service === service ? documents.find((document) => document.id === selection.id) : undefined;
  const page = selected?.pages.find((candidate) => candidate.page === selection?.page);
  const input = draft.service === service ? draft : { service, name: '', text: '' };
  const edit = editing?.service === service && editing.id === selected?.id && editing.page === page?.page ? editing : null;
  const savedEdit = selected?.editorDrafts?.find((draft) => draft.page === page?.page);
  const editConflict = !!edit && !busy && (edit.version !== selected?.version || edit.revision !== selected?.revision);
  const editInvalid = !!edit && (edit.text.length > 50_000 || edit.text.includes('\0'));
  const changedPage = !!edit && edit.text !== page?.text;
  const editSaved = !!edit && !!savedEdit && edit.text === savedEdit.text && edit.version === savedEdit.baseVersion;
  const singlePage = inlineLibrary && selected?.pages.length === 1 ? selected.pages[0] : null;
  const chosenPages = singlePage ? (singlePage.text.trim() ? [singlePage.page] : []) : pageSelection?.service === service && pageSelection.id === selected?.id && pageSelection.version === selected?.version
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
    setScreen('library');
    setPasteOpen(false);
    setFileAccess(null);
    setShowAllDocuments(false);
    setDocumentTask(null); setShowPageChoices(false);
    setExpandedFile(null);
    setReaderTab('read');
    setShowOptions(false);
    void load().catch(() => {
      if (alive.current && current.current === service) setError(t('Could not load documents.', 'Không tải được tài liệu.'));
    });
    return () => { generation.current += 1; alive.current = false; loadRevision.current += 1; };
  }, [service]);
  useEffect(() => {
    if (!importTools || !chatFileRequest || consumedChatFileRequest.current === chatFileRequest) return;
    consumedChatFileRequest.current = chatFileRequest;
    setFileAccess('choose');
  }, [chatFileRequest, importTools]);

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
          setScreen('reader'); setReaderTab('read'); setShowOptions(false);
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
      if (isCurrent()) setError(t('Failed. Your input is kept. Try again.', 'Chưa xử lý được. Nội dung nhập vẫn còn, bạn có thể thử lại.'));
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
    await service.importText(input.name, input.text);
    if (alive.current && current.current === service) {
      setDraft({ service, name: '', text: '' });
      setPasteOpen(false);
    }
  };

  const goBack = () => {
    if (busy) return;
    if (screen === 'reader' && (readerTab === 'use' || showOptions || deletion)) {
      setReaderTab('read'); setShowOptions(false); setDeletion(null);
      return;
    }
    if (inlineLibrary && edit) { editBuffer.current.clear(); setEditing(null); return; }
    setScreen('library');
  };
  useEffect(() => {
    if (!isFocused || screen === 'library') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!isFocused()) return false;
      goBack();
      return true;
    });
    return () => subscription.remove();
  }, [isFocused, screen, readerTab, showOptions, busy, deletion, edit, inlineLibrary]);
  useEffect(() => { scroll.current?.scrollTo({ y: 0, animated: false }); }, [screen, readerTab]);

  const card = { ...surfaceDepth(theme.dark, 'card'), padding: 16, gap: 12, borderRadius: 20, backgroundColor: theme.colors.surface,
    borderWidth: 1, borderColor: theme.colors.outlineVariant };
  const completedDocuments = documents.filter(document => document.status !== 'processing');
  const openDocument = (id: string, action: 'view' | 'use' | 'delete' = 'view') => {
    const document = documents.find(item => item.id === id);
    if (!document || busy) return;
    const remove = action === 'delete';
    const use = action === 'use';
    if (remove) {
      setError('');
      setDeletion({ service, id, revision: document.revision });
      return;
    }
    setDeletion(remove ? { service, id, revision: document.revision } : null);
    setSelection({ service, id: document.id, page: document.pages[0]?.page ?? 1 });
    setEditing(null);
    setScreen('reader'); setReaderTab(use ? 'use' : 'read'); setShowOptions(remove);
    if (use) {
      setDocumentTask(null); setShowPageChoices(false);
      if (!document.savedPageSelection && document.pages[0]?.text.trim()) {
        setPageSelection({ service, id: document.id, version: document.version, pages: [document.pages[0].page] });
      }
    }
  };
  const renderCompleted = (excluded: ReadonlySet<string>) => {
    const available = completedDocuments.filter(document => !excluded.has(document.id));
    const visible = showAllDocuments ? available : available.slice(0, 4);
    return <View style={{ gap: 12 }}>
      {snapshot?.service !== service && !error && <ListLoading label={t('Loading documents', 'Đang tải tài liệu')} />}
      {visible.map(document => {
        const expanded = inlineLibrary && expandedFile === document.id;
        return <View key={document.id} style={{ ...card, borderRadius: 24, padding: 0, overflow: 'hidden' }}>
        <View pointerEvents="none" importantForAccessibility="no" style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 7, zIndex: 1,
          backgroundColor: theme.dark ? '#FFD369' : '#D69A20' }} />
        <Pressable accessibilityRole="button" accessibilityLabel={document.name} accessibilityState={inlineLibrary ? { expanded } : undefined}
        disabled={busy} onPress={() => inlineLibrary ? setExpandedFile(expanded ? null : document.id) : openDocument(document.id)}
        style={({ pressed }) => ({ minHeight: 78, padding: 14, paddingLeft: 20,
          gap: 10, flexDirection: 'row', alignItems: 'center', overflow: 'hidden',
          backgroundColor: pressed ? theme.colors.surfaceVariant : 'transparent' })}>
        <View style={{ ...surfaceDepth(theme.dark, 'control'), width: 44, height: 48, borderRadius: 15,
          alignItems: 'center', justifyContent: 'center', backgroundColor: theme.colors.surface }}>
          <Icon source="file-document-outline" size={24} color={theme.colors.primary} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="titleMedium" numberOfLines={2}>{document.name}</Text>
          <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
            {document.status !== 'ready'
              ? t(`Unfinished, ${document.pages.length} of ${document.pageCount} pages`, `Chưa xong, đã xử lý ${document.pages.length}/${document.pageCount} trang`)
              : t(document.pages.length === 1 ? '1 page' : `${document.pages.length} pages`, `${document.pages.length} trang`)}
          </Text>
        </View>
        <Icon source={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.onSurfaceVariant} />
      </Pressable>
      {expanded && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: 10, paddingBottom: 8 }}>
        {document.status !== 'ready' && importTools && <Button icon="file-restore-outline" contentStyle={{ minHeight: 48 }}
          onPress={() => { setSelection({ service, id: document.id, page: document.pages[0]?.page ?? 1 }); setFileAccess('resume'); }}>
          {t('Continue importing', 'Tiếp tục nhập tệp')}</Button>}
        <IconButton icon="eye-outline" accessibilityLabel={t('View document', 'Xem tài liệu')} onPress={() => openDocument(document.id)} />
        <IconButton icon="delete-outline" iconColor={theme.colors.error} accessibilityLabel={t('Delete document', 'Xóa tài liệu')} onPress={() => openDocument(document.id, 'delete')} />
      </View>}
      </View>;
      })}
      {available.length > 4 && <Button contentStyle={{ minHeight: 48 }} onPress={() => setShowAllDocuments(value => !value)}>
        {showAllDocuments ? t('Show recent', 'Chỉ xem gần đây') : t('View all documents', 'Xem tất cả tài liệu')}
      </Button>}
    </View>;
  };
  const addOptions = [
    { label: t('Choose files', 'Chọn tệp'), icon: 'file-upload-outline', open: () => {
      if (picker.current) { setError(''); setFileAccess('choose'); }
      else setError(t('File import is not available yet.', 'Bản này chưa hỗ trợ nhập tệp.'));
    } },
    { label: t('Paste text', 'Dán văn bản'), icon: 'clipboard-text-outline', open: () => setPasteOpen(true) },
  ] as const;
  const closeUse = () => {
    if (documentTask) { setDocumentTask(null); return; }
    setReaderTab('read');
  };
  const canChoosePages = !inlineLibrary || (selected?.pages.length ?? 0) > 1;
  const useDialog = selected && <KeyboardSafeDialog visible={readerTab === 'use'} busy={busy} placement={inlineLibrary ? 'center' : 'bottom'} onClose={closeUse}
          actions={inlineLibrary ? null : <Button onPress={closeUse} disabled={busy}>{t('Done', 'Xong')}</Button>}>
        {inlineLibrary ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          {documentTask && <IconButton icon="arrow-left" style={{ margin: 0 }} onPress={closeUse}
            accessibilityLabel={t('Back', 'Quay lại')} disabled={busy} />}
          <View style={{ flex: 1, gap: 4 }}>
            <Text accessibilityRole="header" variant="titleLarge">{documentTask === 'chat' ? t('Use in Chat', 'Dùng trong Chat')
              : documentTask === 'calendar' ? t('Use in Calendar', 'Dùng trong Lịch') : t('Use document', 'Dùng tài liệu')}</Text>
            <Text variant="bodyMedium" numberOfLines={2} style={{ color: theme.colors.onSurfaceVariant }}>{selected.name}</Text>
          </View>
          <IconButton icon="close" style={{ margin: 0 }} disabled={busy} accessibilityLabel={t('Close', 'Đóng')}
            onPress={() => { setDocumentTask(null); setReaderTab('read'); }} />
        </View> : <Text accessibilityRole="header" variant="titleLarge">{t('Choose pages', 'Chọn trang')}</Text>}
        {inlineLibrary && canChoosePages && <Pressable accessibilityRole="button" accessibilityState={{ expanded: showPageChoices }}
          onPress={() => setShowPageChoices(value => !value)} style={{ ...card, ...surfaceDepth(theme.dark, showPageChoices ? 'field' : 'control'), backgroundColor: theme.colors.surfaceVariant, borderRadius: 16, padding: 12,
            minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Icon source="file-document-outline" size={20} color={theme.colors.primary} />
          <Text style={{ flex: 1 }}>{chosenPages.length === 1 ? t('1 page selected', 'Đã chọn 1 trang')
            : chosenPages.length ? t(`${chosenPages.length} pages selected`, `Đã chọn ${chosenPages.length} trang`) : t('Choose pages', 'Chọn trang')}</Text>
          <Icon source={showPageChoices ? 'chevron-up' : 'chevron-down'} size={20} color={theme.colors.onSurfaceVariant} />
        </Pressable>}
        {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
        {(!inlineLibrary || canChoosePages && showPageChoices) && selected.pages.map((item) => <Checkbox.Item key={`select-${item.page}`} style={{ minHeight: 48 }} label={t(`Select page ${item.page}`, `Trang ${item.page}`)}
          status={chosenPages.includes(item.page) ? 'checked' : 'unchecked'} disabled={busy || !!edit || !item.text.trim() || selected.status === 'processing'}
          onPress={() => setPageSelection({ service, id: selected.id, version: selected.version,
            pages: chosenPages.includes(item.page) ? chosenPages.filter((number) => number !== item.page) : [...chosenPages, item.page].sort((a, b) => a - b) })} />)}
        {(!inlineLibrary || canChoosePages && showPageChoices) && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
        <Text variant="bodySmall" accessibilityLiveRegion="polite" style={{ flex: 1, color: theme.colors.onSurfaceVariant }}>{selectionSaved
          ? chosenPages.length ? t('Selection saved.', 'Đã lưu lựa chọn.') : t('No pages selected.', 'Chưa chọn trang nào.')
          : t('Selection not saved.', 'Chưa lưu lựa chọn.')}</Text>
        <IconButton icon="check" accessibilityLabel={t('Save selection', 'Lưu lựa chọn')} style={{ margin: 0, width: 48, height: 48 }}
          disabled={busy || !!edit || selectionSaved || selected.status === 'processing'} onPress={() => void run(async () => {
          await service.savePageSelection(selected.id, selected.version, chosenPages, selected.revision);
        })} />
        </View>}
        {inlineLibrary && !documentTask && <View style={{ gap: 8 }}>
          {([
            { key: 'chat', icon: 'chat-outline', title: t('Ask in Chat', 'Hỏi trong Chat'), detail: t('Ask about the document', 'Hỏi đáp theo nội dung'), available: !!onAskDocument || !!ragTools },
            { key: 'calendar', icon: 'calendar-plus', title: t('Draft an event', 'Tạo bản nháp lịch'), detail: t('Extract dates and times', 'Trích ngày giờ từ tài liệu'), available: !!onCreateFromDocument || !!onSelectedContent },
          ] as const).filter(task => task.available).map(task => <Pressable key={task.key}
            accessibilityRole="button" accessibilityLabel={task.title} disabled={busy || !chosenPages.length}
            onPress={() => {
              if (task.key === 'calendar' && !onCreateFromDocument || task.key === 'chat' && !onAskDocument) {
                setDocumentTask(task.key); return;
              }
              if (task.key === 'calendar' && onCreateFromDocument) {
                const pages = selected.pages.filter(item => chosenPages.includes(item.page));
                setReaderTab('read'); setScreen('library');
                onCreateFromDocument({ documentId: selected.id, version: selected.version, pages,
                  text: pages.map(item => item.text).join('\n\n') });
                return;
              }
              void run(async isCurrent => {
                const content = await service.select(selected.id, selected.version, chosenPages);
                if (!isCurrent()) return;
                setReaderTab('read'); setScreen('library');
                onAskDocument?.({ documentId: content.documentId, version: content.version, name: selected.name, pages: chosenPages });
              });
            }} style={({ pressed }) => ({ ...card, borderRadius: 18, minHeight: 78, padding: 12, borderWidth: 0,
              opacity: !chosenPages.length ? 0.55 : pressed ? 0.78 : 1, flexDirection: 'row', alignItems: 'center',
              backgroundColor: theme.colors.surface })}>
            <View style={{ width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center',
              backgroundColor: theme.colors.surface }}>
              <Icon source={task.icon} size={24} color={task.key === 'chat' ? theme.colors.tertiary : theme.colors.primary} />
            </View>
            <View style={{ flex: 1, gap: 4 }}>
              <Text variant="titleMedium" style={{ color: theme.colors.onSurface }}>{task.title}</Text>
              <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{task.detail}</Text>
            </View>
            <Icon source="chevron-right" size={18} color={theme.colors.onSurfaceVariant} />
          </Pressable>)}
        </View>}
        {(!inlineLibrary || documentTask === 'calendar') && onSelectedContent && chosenPages.length > 0 && <Button icon="calendar-plus" contentStyle={{ minHeight: 48 }} disabled={busy || !!edit || !!uploadingCalendarDocumentId} onPress={() => void run(async () => {
          const content = await service.select(selected.id, selected.version, chosenPages);
          if (current.current === service && alive.current) { setReaderTab('read'); if (inlineLibrary) setScreen('library'); onSelectedContent(content); }
        })}>{t('Draft a calendar event', 'Tạo bản nháp lịch')}</Button>}
        {(!inlineLibrary || documentTask === 'chat') && ragTools && chosenPages.length > 0 && <DocumentRagPanel compact documents={service} tools={ragTools} documentId={selected.id} version={selected.version} name={selected.name}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'}
          onAsk={onAskDocument && (selection => { setReaderTab('read'); if (inlineLibrary) setScreen('library'); onAskDocument(selection); })} />}
        {(!inlineLibrary || documentTask === 'calendar') && cloudTools && chosenPages.length > 0 && <CloudSubmitPanel documents={service} tools={cloudTools} documentId={selected.id} version={selected.version}
          pages={chosenPages} disabled={busy || !!edit || selected.status === 'processing'} />}
        </KeyboardSafeDialog>;
  const applyEditButton = edit && selected && <Button mode="contained" style={inlineLibrary ? { marginLeft: 'auto' } : undefined} contentStyle={{ minHeight: 48 }} disabled={busy || inlineLibrary && !changedPage || editInvalid || editConflict || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              const updated = await service.editPage(edit.id, edit.version, edit.page, edit.text, { expectedRevision: edit.revision, consumeEditorDraft: true });
              // The page is saved at this point; index cleanup failing must not look like a failed
              // edit or leave the editor on the old version (which would show a false conflict).
              if (isCurrent()) {
                editBuffer.current.delete(edit.page);
                setEditing(inlineLibrary && selected.pages.length > 1
                  ? { ...edit, version: updated.version, revision: updated.revision } : null);
                setNotice(t('Edit applied.', 'Đã áp dụng chỉnh sửa.'));
              }
              if (ragTools) {
                let cleanup: string;
                try { cleanup = await ragTools.service.forget(edit.id); } catch { cleanup = 'cleanup_pending'; }
                if (cleanup === 'cleanup_pending' && isCurrent()) {
                  setNotice(t('Edit applied. The old document index is not cleaned up yet; prepare the document again before asking.', 'Đã áp dụng chỉnh sửa. Chỉ mục cũ chưa dọn xong; hãy chuẩn bị lại tài liệu trước khi hỏi.'));
                }
              }
            })}>{t('Apply edit', 'Áp dụng')}</Button>;
  const reader = screen === 'reader' && selected && !deletion && <View style={{ gap: 14 }}>
        <KeyboardSafeDialog visible={showOptions} busy={busy} placement="bottom"
          onClose={() => { setShowOptions(false); setDeletion(null); }}
          actions={<Button onPress={() => { setShowOptions(false); setDeletion(null); }}>{t('Close', 'Đóng')}</Button>}>
          <Text variant="titleLarge">{t('Document options', 'Tùy chọn tài liệu')}</Text>
          {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
        <View style={{ gap: 6 }}>
          {page && onSelectedContent && <Button icon="calendar-plus" contentStyle={{ minHeight: 48, justifyContent: 'flex-start' }}
            accessibilityLabel={t('Draft an event from this page', 'Tạo bản nháp lịch từ trang này')}
            disabled={busy || !!uploadingCalendarDocumentId || !page.text.trim()}
            onPress={() => void run(async (isCurrent) => {
              const content = await service.select(selected.id, selected.version, [page.page]);
              if (isCurrent()) { setShowOptions(false); onSelectedContent(content); }
            })}>{t('Draft a calendar event', 'Tạo bản nháp lịch')}</Button>}
          <Button icon="delete-outline" textColor={theme.colors.error} contentStyle={{ minHeight: 48, justifyContent: 'flex-start' }}
            disabled={busy || !!edit || selected.status === 'processing'}
            onPress={() => setDeletion({ service, id: selected.id, revision: selected.revision })}>
            {t('Delete document', 'Xóa tài liệu')}
          </Button>
        </View>
        </KeyboardSafeDialog>
        {!!selected.editorDrafts?.length && <View style={{ gap: 8 }}>
          <Text>{t('Drafts not applied yet', 'Nháp chưa áp dụng')}</Text>
          {selected.editorDrafts.map((draft) => <Button key={draft.page} contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => {
            setSelection({ service, id: selected.id, page: draft.page });
            setEditing({ service, id: selected.id, page: draft.page, version: draft.baseVersion, revision: selected.revision, text: draft.text });
          }}>{t(`Resume saved edit on page ${draft.page}`, `Tiếp tục bản nháp trang ${draft.page}`)}</Button>)}
        </View>}
        {selected.status !== 'ready' && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
          {t(`${selected.pages.length} of ${selected.pageCount} pages ready`, `Đã xử lý ${selected.pages.length}/${selected.pageCount} trang`)}
        </Text>}
        {selected.status !== 'ready' && selected.status !== 'processing' && importTools && <Button icon="file-restore-outline"
          contentStyle={{ minHeight: 48 }} onPress={() => setFileAccess('resume')}>{t('Continue importing', 'Tiếp tục nhập tệp')}</Button>}
        <View style={{ gap: 12 }}>
        {inlineLibrary && edit && page && selected.pages.length > 1 && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          {([-1, 1] as const).map(direction => {
            const index = selected.pages.findIndex(item => item.page === page.page);
            const target = selected.pages[index + direction];
            return <IconButton key={direction} icon={direction === -1 ? 'chevron-left' : 'chevron-right'}
              style={{ margin: 0, width: 48, height: 48 }} disabled={busy || !target || editConflict}
              accessibilityLabel={direction === -1 ? t('Previous page', 'Trang trước') : t('Next page', 'Trang sau')}
              onPress={() => {
                if (!target) return;
                editBuffer.current.set(edit.page, edit.text);
                setSelection({ service, id: selected.id, page: target.page });
                setEditing({ service, id: selected.id, page: target.page, version: selected.version,
                  revision: selected.revision, text: editBuffer.current.get(target.page) ?? target.text });
              }} />;
          })}
        </View>}
        {selected.pages.length > 1 && !(inlineLibrary && edit) && <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingBottom: 4 }}>
          {selected.pages.map((item) => <Button key={item.page} contentStyle={{ minHeight: 48 }} disabled={busy || !!edit}
            accessibilityState={{ selected: item.page === page?.page }} mode={item.page === page?.page ? 'contained' : 'outlined'} accessibilityLabel={`${t('Page', 'Trang')} ${item.page}`} onPress={() => {
            setSelection({ service, id: selected.id, page: item.page });
            setEditing(null);
          }}>{item.page}</Button>)}
        </ScrollView>}
        {page && <View style={inlineLibrary ? { gap: 16 } : {
          ...surfaceDepth(theme.dark, 'card'), padding: 20, gap: 16, borderRadius: 18, backgroundColor: theme.colors.surface,
        }}>
          <Text variant="labelLarge" style={{ color: theme.colors.onSurfaceVariant }}>
            {t(`Page ${page.page} of ${selected.pageCount}`, `Trang ${page.page}/${selected.pageCount}`)}
          </Text>
          {edit ? <TextInput accessibilityLabel={t('Page text', 'Nội dung trang')} mode="outlined" label={t('Page text', 'Nội dung trang')} value={edit.text} multiline style={{ minHeight: inlineLibrary ? 220 : 120 }} contentStyle={inlineLibrary ? { textAlignVertical: 'top' } : undefined} error={editInvalid} disabled={busy} onChangeText={(text) => setEditing({ ...edit, text })} /> : inlineLibrary ? <View style={{ ...surfaceDepth(theme.dark, 'field'), borderWidth: 1, borderColor: theme.colors.outline,
            borderRadius: 4, backgroundColor: theme.colors.surface, paddingHorizontal: 14, paddingBottom: 14 }}>
            <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant, backgroundColor: theme.colors.surface,
              marginTop: -9, paddingHorizontal: 4, alignSelf: 'flex-start' }}>{t('Page text', 'Nội dung trang')}</Text>
            <Text variant="bodyLarge" style={{ lineHeight: 26, marginTop: 4 }} selectable>{page.text || t('No text.', 'Trang trống.')}</Text>
          </View> : <Text variant="bodyLarge" style={{ lineHeight: 27 }} selectable>{page.text || t('No text.', 'Trang trống.')}</Text>}
          {edit ? <>
            <HelperText type={editInvalid ? 'error' : 'info'} visible>{editInvalid
              ? t('Max 50,000 characters, no binary characters.', 'Tối đa 50.000 ký tự, không ký tự nhị phân.') : t(`${edit.text.length}/50,000`, `${edit.text.length}/50.000`)}</HelperText>
            {!inlineLibrary && <Text accessibilityLiveRegion="polite">{editSaved
              ? t('Draft saved.', 'Đã lưu nháp.')
              : t('Draft not saved.', 'Nháp chưa lưu.')}</Text>}
            {editConflict && <View style={{ gap: 8 }}>
              <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{t('The document changed. Review the latest page first.', 'Tài liệu đã thay đổi. Xem trang mới nhất trước.')}</Text>
              <Text variant="labelLarge">{t('Latest page', 'Trang mới nhất')}</Text>
              <Text selectable>{page.text || t('Empty page', 'Trang trống')}</Text>
              <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ ...edit, version: selected.version, revision: selected.revision })}>
                {t('Keep my edit', 'Giữ bản của tôi')}
              </Button>
            </View>}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
            {!inlineLibrary && <Button contentStyle={{ minHeight: 48 }} disabled={busy || editInvalid || editConflict || editSaved || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
              const saved = await service.saveEditorDraft(edit.id, edit.version, edit.page, edit.text, edit.revision);
              if (isCurrent()) { setEditing({ ...edit, revision: saved.revision }); setNotice(t('Draft saved. The page is unchanged.', 'Đã lưu nháp. Nội dung trang chưa đổi.')); }
            })}>{t('Save draft', 'Lưu nháp')}</Button>}
            {!inlineLibrary && savedEdit && (!editSaved || editConflict) && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing({ service, id: selected.id, page: page.page, version: savedEdit.baseVersion, revision: selected.revision, text: savedEdit.text })}>
              {t('Restore draft', 'Khôi phục nháp')}
            </Button>}
            {!inlineLibrary && applyEditButton}
            {!inlineLibrary && <IconButton icon="close" accessibilityLabel={t('Close', 'Đóng')} style={{ margin: 0, width: 48, height: 48 }} disabled={busy} onPress={() => setEditing(null)} />}
            </View>
          </> : null}
          {!inlineLibrary && savedEdit && <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => void run(async (isCurrent) => {
            const next = await service.discardEditorDraft(selected.id, page.page, selected.revision);
            if (isCurrent()) { if (edit) setEditing({ ...edit, revision: next.revision }); setNotice(t('Draft deleted.', 'Đã xóa nháp.')); }
          })}>{t('Delete draft', 'Xóa nháp')}</Button>}
        </View>}
        </View>


      </View>;
  const readerButtons = screen === 'reader' && selected && (edit ? inlineLibrary ? applyEditButton : null : <>
        {page && <Button compact mode="outlined" icon="pencil-outline" style={inlineLibrary ? { maxWidth: '100%' } : undefined} contentStyle={{ minHeight: 48 }}
          disabled={busy || selected.status === 'processing'}
          onPress={() => {
            setShowOptions(false);
            editBuffer.current.clear();
            setEditing({ service, id: selected.id, version: savedEdit?.baseVersion ?? selected.version,
              revision: selected.revision, page: page.page, text: savedEdit?.text ?? page.text });
            scroll.current?.scrollTo({ y: 0, animated: false });
          }}>{t('Edit page', 'Sửa trang')}</Button>}
        <Button mode="contained" style={inlineLibrary ? { maxWidth: '100%' } : { flexGrow: 1 }} contentStyle={{ minHeight: 48 }}
          accessibilityLabel={t('Use pages', 'Dùng tài liệu')} disabled={busy || !selected.pages.length}
          onPress={() => {
            if (page?.text.trim() && !chosenPages.length && pageSelection?.id !== selected.id && (inlineLibrary || selected.pages.length === 1)) {
              setPageSelection({ service, id: selected.id, version: selected.version, pages: [page.page] });
            }
            setShowOptions(false); setDeletion(null); setDocumentTask(null); setShowPageChoices(false); setReaderTab('use');
          }}>
          {t('Use document', 'Dùng tài liệu')}
        </Button>
        {!inlineLibrary && <IconButton icon="dots-vertical" style={{ margin: 0, width: 48, height: 48 }}
          accessibilityLabel={t('Document options', 'Tùy chọn tài liệu')} accessibilityState={{ expanded: showOptions }}
          disabled={busy} onPress={() => {
            setShowOptions(true);
            setDeletion(null);
          }} />}
  </>);
  const readerActions = inlineLibrary ? readerButtons : readerButtons && <View style={{
    backgroundColor: theme.colors.surface, borderTopWidth: 1, borderColor: theme.colors.outlineVariant,
  }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8,
      width: '100%', maxWidth: 720, alignSelf: 'center', paddingVertical: 8,
      paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right }}>
      {readerButtons}
    </View>
  </View>;
  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScreenHeader title={!inlineLibrary && screen === 'reader' ? selected?.name ?? t('Document', 'Tài liệu') : t('Documents', 'Tài liệu')}
      leading={!inlineLibrary && screen !== 'library' && <IconButton icon="arrow-left" size={24} style={{ margin: 0, width: 48, height: 48 }}
        accessibilityLabel={t('Back', 'Quay lại')} disabled={busy} onPress={goBack} />}
    />
    {busy && !pasteOpen && <ProgressBar indeterminate accessibilityRole="progressbar" accessibilityLabel={t('Working', 'Đang xử lý')} />}
    <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right, paddingBottom: 24 + insets.bottom, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      {(inlineLibrary || screen === 'library') && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          {addOptions.map(option => (
            <Pressable key={option.icon} accessibilityRole="button" accessibilityLabel={option.label}
              onPress={option.open}
              style={({ pressed }) => ({ ...surfaceDepth(theme.dark, pressed ? 'field' : 'card'), flexGrow: 1, flexBasis: 124, minHeight: 88, justifyContent: 'center', gap: 8,
                borderRadius: 22, padding: 14,
                backgroundColor: pressed ? theme.colors.surfaceVariant : theme.colors.surface })}>
              <View style={{ ...surfaceDepth(theme.dark, 'control'), width: 36, height: 36, borderRadius: 12,
                backgroundColor: option.icon === 'file-upload-outline' ? theme.colors.primaryContainer : theme.colors.tertiaryContainer,
                alignItems: 'center', justifyContent: 'center' }}>
                <Icon source={option.icon} color={option.icon === 'file-upload-outline' ? theme.colors.primary : theme.colors.tertiary} size={21} />
              </View>
              <Text variant="titleSmall">{option.label}</Text>
            </Pressable>
          ))}
        </View>
      )}
      {/* No idle device banner: warnings appear only on running/paused processing inside the import panel. */}
      {importTools && <DocumentImportPanel tools={importTools} scope={service} pickerRef={picker} sharedFiles={sharedFiles} onSharedFilesOpened={onSharedFilesOpened} readDeviceStatus={readDeviceStatus}
        saveText={async (file, content) => { await service.importText(file.name, content, file.kind === 'markdown' ? 'markdown' : 'text'); }}
        resumeDocument={selected && selected.status !== 'ready' && selected.status !== 'processing' ? { documentId: selected.id, version: selected.version, name: selected.name, pagesDone: selected.pages.length, pageCount: selected.pageCount } : null}
        onSettled={() => {
        if (alive.current && current.current === service) void load().catch(() => {
          if (alive.current && current.current === service) setError(t('Could not load documents.', 'Không tải được tài liệu.'));
        });
      }} />}
      <KeyboardSafeDialog visible={pasteOpen} busy={busy} placement="bottom" onClose={() => setPasteOpen(false)}
        actionsLayout="row" actions={<>
          <Button onPress={() => setPasteOpen(false)} disabled={busy}>{t('Close', 'Đóng')}</Button>
          <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(importText)}>{t('Save', 'Lưu')}</Button>
        </>}>
      <Text accessibilityRole="header" variant="titleLarge">{t('Paste text', 'Dán văn bản')}</Text>
      <TextInput mode="outlined" label={t('Document name', 'Tên tài liệu')} placeholder={t('Example: Lecture notes', 'Ví dụ: Ghi chú bài giảng')} value={input.name} error={invalid === 'name'} disabled={busy} onChangeText={(name) => { setDraft({ ...input, name }); setInvalid(null); }} />
      {invalid === 'name' && <HelperText type="error" visible>{t('Enter a name of 1–200 characters.', 'Nhập tên từ 1–200 ký tự.')}</HelperText>}
      <TextInput mode="outlined" label={t('Text content', 'Nội dung')} placeholder={t('Paste text here', 'Dán nội dung')} value={input.text} multiline style={{ minHeight: 144 }} error={invalid === 'text'} disabled={busy} onChangeText={(text) => { setDraft({ ...input, text }); setInvalid(null); }} />
      <HelperText type={invalid === 'text' ? 'error' : 'info'} visible>{invalid === 'text' ? t('Enter 1–50,000 characters.', 'Nhập từ 1–50.000 ký tự.') : t(`${input.text.length}/50,000`, `${input.text.length}/50.000`)}</HelperText>
      {busy && <DocumentProcessingIndicator label={t('Saving document', 'Đang lưu tài liệu')} />}
      {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
      </KeyboardSafeDialog>
      <KeyboardSafeDialog visible={fileAccess !== null} busy={false} placement="bottom" onClose={() => setFileAccess(null)}
        actionsLayout="row" actions={<>
          <Button onPress={() => setFileAccess(null)}>{t('Cancel', 'Hủy')}</Button>
          <Button mode="contained" contentStyle={{ minHeight: 48 }} onPress={() => {
            const access = fileAccess;
            setFileAccess(null);
            if (access === 'resume') picker.current?.resume();
            else if (access === 'choose') picker.current?.open();
          }}>{t('Continue to file picker', 'Mở trình chọn tệp')}</Button>
        </>}>
        <Text accessibilityRole="header" variant="titleLarge">{t('Allow access to selected files?', 'Cho phép đọc tệp đã chọn?')}</Text>
        <Text>{t('Lens reads only the file you choose and processes it on this device.',
          'Lens chỉ đọc tệp bạn chọn và xử lý ngay trên máy.')}</Text>
      </KeyboardSafeDialog>
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {uploadingCalendarDocumentId && <DocumentProcessingIndicator label={t('Sending pages for a calendar draft', 'Đang gửi nội dung để tạo bản nháp lịch')} />}
      {!!error && !pasteOpen && !showOptions && readerTab !== 'use' && (!inlineLibrary || screen !== 'reader') && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        {snapshot?.service !== service && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(load)}>{t('Reload', 'Tải lại')}</Button>}
      </View>}
      <View style={inlineLibrary || screen === 'library' ? undefined : { display: 'none' }}>
        {cloudOverview ? cloudOverview(renderCompleted, completedDocuments.length > 0, openDocument) : <>
          <Text accessibilityRole="header" variant="titleMedium" style={{ color: theme.colors.primary }}>{t('Files on this device', 'Tệp trên máy')}</Text>
          {renderCompleted(new Set())}
          {snapshot?.service === service && completedDocuments.length === 0 && !error && <DocumentsEmpty />}
        </>}
      </View>
      {!inlineLibrary && reader}
    </ScrollView>
    {!inlineLibrary && readerActions}
    {inlineLibrary && screen === 'reader' && selected && !deletion && readerTab !== 'use' && <KeyboardSafeDialog visible busy={busy} onClose={goBack}
      actions={readerActions} actionsLayout="row">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text accessibilityRole="header" variant="titleLarge" style={{ flex: 1 }}>{selected.name}</Text>
        <IconButton icon="close" accessibilityLabel={t('Close document', 'Đóng tài liệu')} onPress={goBack} disabled={busy} />
      </View>
      {!!error && !showOptions && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
      {reader}
    </KeyboardSafeDialog>}
    {deletingDocument && deletion && <KeyboardSafeDialog visible busy={busy}
      onClose={() => { setDeletion(null); setError(''); }} actionsLayout="row"
      actions={<>
        <Button disabled={busy} onPress={() => { setDeletion(null); setError(''); }}>{t('Keep', 'Giữ lại')}</Button>
        <Button mode="contained" buttonColor={theme.colors.error} disabled={busy || deletingDocument.status === 'processing'}
          onPress={() => void run(async (isCurrent) => {
            const latest = await service.read(deletingDocument.id);
            if (!isCurrent()) return;
            if (latest.revision !== deletion.revision || latest.status === 'processing') {
              setError(t('Document changed. Close and try again.', 'Tài liệu đã thay đổi. Đóng rồi thử lại.'));
              return;
            }
            if (ragTools && await ragTools.service.forget(deletingDocument.id) === 'cleanup_pending') {
              if (isCurrent()) setError(t('Index cleanup pending. Document kept; confirm again to retry.', 'Chưa dọn xong chỉ mục, tài liệu vẫn giữ. Xác nhận lại để thử tiếp.'));
              return;
            }
            if (!isCurrent()) return;
            await service.delete(deletingDocument.id);
            if (isCurrent()) {
              setSelection(null); setEditing(null); setPageSelection(null); setDeletion(null);
              setScreen('library'); setShowOptions(false);
              feedback.show(t('Document deleted.', 'Đã xóa tài liệu.'));
            }
          })}>{t('Confirm delete', 'Xác nhận xóa')}</Button>
      </>}>
      <Text accessibilityRole="header" variant="titleLarge">{t('Delete document?', 'Xóa tài liệu?')}</Text>
      <Text variant="titleMedium">{deletingDocument.name}</Text>
      <Text>{t('Delete this document and its drafts from this device?', 'Bạn có đồng ý xóa tài liệu và bản nháp khỏi máy này không?')}</Text>
      {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
    </KeyboardSafeDialog>}
    {useDialog}
  </KeyboardAvoidingView>;
}
