import { useEffect, useRef, useState, type ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Button, HelperText, Text, TextInput, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { DocumentService } from '../services/document-service';
import type { LocalDocument, SelectedContent } from '../types/document.types';

export interface DocumentsScreenProps {
  service: DocumentService;
  onSelectedContent?: (content: SelectedContent) => void;
  importPanel?: ReactNode;
  refreshVersion?: number;
}

/** Text import works through the local service; native picker/OCR is a separate integration. */
export function DocumentsScreen({ service, onSelectedContent, importPanel, refreshVersion = 0 }: DocumentsScreenProps) {
  const { t } = usePreferences();
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState<{ service: DocumentService; documents: LocalDocument[] } | null>(null);
  const [selection, setSelection] = useState<{ service: DocumentService; id: string; page: number } | null>(null);
  const [draft, setDraft] = useState<{ service: DocumentService; name: string; text: string }>({ service, name: '', text: '' });
  const [editing, setEditing] = useState<{ service: DocumentService; id: string; version: number; page: number; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [invalid, setInvalid] = useState<'name' | 'text' | null>(null);
  const alive = useRef(false);
  const lock = useRef(false);
  const loadRevision = useRef(0);
  const current = useRef(service);
  current.current = service;
  const documents = snapshot?.service === service ? snapshot.documents : [];
  const selected = selection?.service === service ? documents.find((document) => document.id === selection.id) : undefined;
  const page = selected?.pages.find((candidate) => candidate.page === selection?.page);
  const input = draft.service === service ? draft : { service, name: '', text: '' };
  const edit = editing?.service === service && editing.id === selected?.id && editing.page === page?.page ? editing : null;

  const load = async () => {
    const revision = ++loadRevision.current;
    const next = await service.list();
    if (alive.current && current.current === service && loadRevision.current === revision) setSnapshot({ service, documents: next });
  };

  useEffect(() => {
    alive.current = true;
    lock.current = false;
    setBusy(false);
    setError('');
    setInvalid(null);
    void load().catch(() => {
      if (alive.current && current.current === service) setError(t('Could not read local documents.', 'Không đọc được tài liệu local.'));
    });
    return () => { alive.current = false; loadRevision.current += 1; };
  }, [service]);

  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await operation(); await load(); }
    catch {
      if (alive.current && current.current === service) setError(t('The operation failed. Your input is kept; check limits or reload the latest version.', 'Thao tác lỗi. Nội dung nhập được giữ lại; kiểm tra giới hạn hoặc tải phiên bản mới nhất.'));
    } finally {
      if (alive.current && current.current === service) { lock.current = false; setBusy(false); }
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

  useEffect(() => { void load().catch(() => undefined); }, [service, refreshVersion]);

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: 16 + insets.left, paddingRight: 16 + insets.right, paddingBottom: 24 + insets.bottom, gap: 16, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      <Text variant="headlineMedium">{t('Local documents', 'Tài liệu local')}</Text>
      <Text>{t('Paste TXT/Markdown text to preview and edit. Nothing is uploaded automatically.', 'Dán nội dung TXT/Markdown để xem và sửa. Nội dung không tự tải lên cloud.')}</Text>
      {importPanel ?? <Text>{t('Attachments: up to 3 files · 25 MB/file · 50 pages/PDF. Native file import is waiting for integration.', 'Tệp đính kèm: tối đa 3 tệp · 25 MB/tệp · 50 trang/PDF. Nhập tệp native đang chờ tích hợp.')}</Text>}
      {busy && <ActivityIndicator accessibilityLabel={t('Working', 'Đang xử lý')} />}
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
        {selected.status !== 'ready' && <Text accessibilityLiveRegion="polite">{t('Partial or paused document · only available pages can be selected.', 'Tài liệu một phần hoặc tạm dừng · chỉ chọn được trang đã có.')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {selected.pages.map((item) => <Button key={item.page} contentStyle={{ minHeight: 48 }} disabled={busy} mode={item.page === page?.page ? 'contained' : 'outlined'} accessibilityLabel={`${t('Page', 'Trang')} ${item.page}`} onPress={() => {
            setSelection({ service, id: selected.id, page: item.page });
            setEditing(null);
          }}>{item.page}</Button>)}
        </View>
        {page && <>
          {edit ? <TextInput mode="outlined" label={t('Page text', 'Nội dung trang')} value={edit.text} multiline disabled={busy} onChangeText={(text) => setEditing({ ...edit, text })} /> : <Text selectable>{page.text || t('No text on this page.', 'Trang này chưa có chữ.')}</Text>}
          {edit ? <>
            <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
              await service.editPage(edit.id, edit.version, edit.page, edit.text);
              if (current.current === service && alive.current) setEditing(null);
            })}>{t('Save correction', 'Lưu chỉnh sửa')}</Button>
            <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => setEditing(null)}>{t('Keep original', 'Giữ nội dung gốc')}</Button>
          </> : <Button contentStyle={{ minHeight: 48 }} disabled={busy || selected.status === 'processing'} onPress={() => setEditing({ service, id: selected.id, version: selected.version, page: page.page, text: page.text })}>{t('Correct page text', 'Sửa nội dung trang')}</Button>}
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
