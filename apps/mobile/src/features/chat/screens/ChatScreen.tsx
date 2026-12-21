import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, BackHandler, Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput as NativeTextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HelperText, Icon, IconButton, List, ProgressBar, Text, useTheme } from 'react-native-paper';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ChatService } from '../services/chat-service';
import { markdownAnswer, type MarkdownSpan } from '../services/markdown-segments';
import { chatErrorLabel } from '../services/chat-error-copy';
import { CHAT_LIMITS } from '../services/chat-policy';
import { CALENDAR_INSTRUCTIONS, composeSubmission, displayPrompt, groupDigits } from '../services/composer-prompt';
import { canAskAgain, canReport, proposalErrorLabel, proposalLabel, turnStatusLabel } from '../services/chat-turn-copy';
import { cloneSelection, type ChatConsent, type ChatRagSelection, type ChatSourceRef, type ChatToolProposal, type ChatTurn, type Conversation, type ConversationSummary } from '../types/chat.types';

export interface ChatScreenProps {
  service: ChatService;
  /** A mounted tab must not intercept Back while another screen is focused. */
  isFocused?: () => boolean;
  /** Root presents disclosure/provider eligibility; null means declined. */
  requestConsent?: (conversationId: string, turn: ChatTurn, options?: { directTextSend: true }) => Promise<ChatConsent | null>;
  /**
   * Document version the next question is about, chosen in Documents and confirmed indexed
   * (RagIndexService.canAsk). Null/undefined means ordinary chat.
   */
  ragSelection?: ChatRagSelection | null;
  /** Clears the selection; switching to ordinary chat is always the user's explicit choice (BR-26). */
  onClearRagSelection?: () => void;
  canPickDeviceFile?: boolean;
  onChooseAttachment?: (source: 'device' | 'library') => void;
  /** Opens the cited page through Documents; the source must come from this turn's citations. */
  onOpenCitation?: (selection: ChatRagSelection, source: ChatSourceRef) => void;
  /**
   * Hands a proposal to its owning feature (e.g. Calendar draft) for review; chat never executes it.
   * A rejection is shown to the user, e.g. from `createToolProposalReviewer`.
   */
  onReviewToolProposal?: (proposal: ChatToolProposal) => void | Promise<void>;
  /** Resolves only after the platform clipboard has accepted the plain text. */
  copyText?: (text: string) => Promise<void>;
  /** @deprecated Kept for host compatibility; the long setup panel is no longer rendered. The chip shows progress. */
  renderAttachmentSetup?: (selection: ChatRagSelection) => ReactNode;
  /** Read-only recheck of the attached document version/index before queuing or sending a document question. */
  canAskDocument?: (selection: ChatRagSelection) => Promise<boolean>;
  /**
   * Host prepares the attached document (exact pages, index consent, indexing) when it is not ready yet.
   * Resolves true only when the document can be asked; false keeps the composer as typed and creates no turn.
   */
  onPrepareDocument?: (selection: ChatRagSelection) => Promise<boolean>;
  /** Stops an in-flight `onPrepareDocument` when the user presses Stop. */
  onCancelPreparation?: () => void;
  /** Opens the AI-answer report flow (Phát, reports feature); chat sends nothing itself. Offered from the answer's long-press menu. */
  onReportAnswer?: (turn: ChatTurn) => void;
}

type Snapshot = { service: ChatService; conversations: ConversationSummary[]; selected: Conversation | null };
type Composer = { text: string; calendar?: boolean; rag?: ChatRagSelection };

/** Integration-ready screen. It does not create a transport, credential or database. */
export function ChatScreen({ service, isFocused, requestConsent, ragSelection, onClearRagSelection, onChooseAttachment, canPickDeviceFile = true, onOpenCitation, onReviewToolProposal, copyText, canAskDocument, onPrepareDocument, onCancelPreparation, onReportAnswer }: ChatScreenProps) {
  const theme = useTheme();
  const { t } = usePreferences();
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selection, setSelection] = useState<{ service: ChatService; id: string } | null>(null);
  const [drafts, setDrafts] = useState<{ service: ChatService; values: Map<string | null, Composer> }>(() => ({ service, values: new Map([[null, { text: '' }]]) }));
  const [busy, setBusy] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [projectName, setProjectName] = useState<string | null>(null);
  const [savedProjects, setSavedProjects] = useState<string[]>([]);
  const [rowMenu, setRowMenu] = useState<string | null>(null);
  const [historyEdit, setHistoryEdit] = useState<{ id: string; kind: 'title' | 'project'; text: string } | null>(null);
  const [toolsOpen, setToolsOpen] = useState(false);
  /** True from pressing Send until the turn settles; the send button is the Stop control meanwhile. */
  const [sending, setSending] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [answerMenu, setAnswerMenu] = useState<string | null>(null);
  useEffect(() => {
    if (!toolsOpen && !answerMenu) return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isFocused && !isFocused()) return false;
      setToolsOpen(false); setAnswerMenu(null);
      return true;
    });
    return () => subscription.remove();
  }, [toolsOpen, answerMenu, isFocused]);
  const transcript = useRef<ScrollView>(null);
  const followTranscript = useRef(true);
  const [error, setError] = useState('');
  // A send failure is already shown on its own turn (reason + retry), so the screen banner stays hidden for it.
  const [errorOnTurn, setErrorOnTurn] = useState(false);
  const [fieldError, setFieldError] = useState(false);
  const [notice, setNotice] = useState('');
  const reloadId = useRef(0);
  const alive = useRef(false);
  const lock = useRef(false);
  const lifecycle = useRef(0);
  const selectionGeneration = useRef(0);
  const currentService = useRef(service);
  currentService.current = service;
  const conversations = snapshot?.service === service ? snapshot.conversations : [];
  const selectedId = selection?.service === service ? selection.id : null;
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const selected = snapshot?.service === service && snapshot.selected?.id === selectedId ? snapshot.selected : undefined;
  const lastTurn = selected?.turns.at(-1);
  const unfinishedLast = !!lastTurn && (lastTurn.status === 'queued' || canAskAgain(lastTurn.status));
  const composer = drafts.service === service ? drafts.values.get(selectedId) : selectedId === null ? { text: '' } : undefined;
  const prompt = composer?.text ?? '';
  const submission = composeSubmission(prompt, composer?.calendar, t(...CALENDAR_INSTRUCTIONS));
  const { calendar: calendarMode, message } = submission;
  const calendarBlue = theme.dark ? '#9EC5FF' : '#1A73E8';
  const folderAmber = theme.dark ? '#F2C46B' : '#B7791F';
  const currentRag = composer?.rag;
  /** True while the screen, its lifecycle generation and its service are unchanged since `generation` was read. */
  const isCurrent = (generation: number): boolean =>
    alive.current && lifecycle.current === generation && currentService.current === service;
  const showCount = (value: number) => t(groupDigits(value, ','), groupDigits(value, '.'));
  const savedDraft = selected?.composerDraft;
  const draftSaved = !!savedDraft && savedDraft.text === prompt &&
    (savedDraft.rag?.documentId ?? null) === (currentRag?.documentId ?? null) && (savedDraft.rag?.version ?? null) === (currentRag?.version ?? null);
  const updateComposer = (id: string | null, value: Composer) => setDrafts((previous) => {
    const values = new Map(previous.service === service ? previous.values : [[null, { text: '' }] as const]);
    values.set(id, { ...value, ...(value.rag ? { rag: cloneSelection(value.rag) } : {}) });
    return { service, values };
  });

  const load = async () => {
    const id = ++reloadId.current;
    try {
      const next = await service.list();
      const selected = selectedIdRef.current && next.some((conversation) => conversation.id === selectedIdRef.current)
        ? await service.read(selectedIdRef.current) : null;
      if (alive.current && currentService.current === service && reloadId.current === id) {
        setSnapshot({ service, conversations: next, selected });
      }
    } catch {
      if (alive.current && currentService.current === service) setError(t('Could not load history.', 'Không tải được lịch sử.'));
    }
  };

  useEffect(() => {
    lifecycle.current += 1;
    alive.current = true;
    setBusy(false);
    setHistoryOpen(false);
    setProjectName(null); setSavedProjects([]);
    setRowMenu(null);
    setHistoryEdit(null);
    setToolsOpen(false);
    setSending(false); setPreparing(false); setAnswerMenu(null);
    setError('');
    setNotice('');
    setFieldError(false);
    lock.current = false;
    setDrafts((previous) => previous.service === service ? previous : { service, values: new Map([[null, { text: '' }]]) });
    void load();
    const unsubscribe = service.subscribe(() => { void load(); });
    return () => {
      lifecycle.current += 1;
      alive.current = false;
      reloadId.current += 1;
      unsubscribe();
      service.cancel();
    };
  }, [service]);

  useEffect(() => {
    void load();
  }, [selectedId, service]);

  useEffect(() => {
    if (!selected || selected.id !== selectedId) return;
    setDrafts((previous) => {
      if (previous.service === service && previous.values.has(selected.id)) return previous;
      const values = new Map(previous.service === service ? previous.values : [[null, { text: '' }] as const]);
      const saved = selected.composerDraft;
      values.set(selected.id, { text: saved?.text ?? '', ...(saved?.rag ? { rag: cloneSelection(saved.rag) } : {}) });
      return { service, values };
    });
  }, [service, selectedId, selected?.id]);

  const incomingRag = ragSelection ? `${ragSelection.documentId}:${ragSelection.version}:${ragSelection.name ?? ''}:${ragSelection.pages?.join(',') ?? ''}` : '';
  useEffect(() => {
    if (ragSelection) updateComposer(selectedId, { text: prompt, calendar: composer?.calendar, rag: cloneSelection(ragSelection) });
  }, [service, incomingRag]);

  const run = async (operation: () => Promise<void>, sending = false) => {
    if (lock.current) return;
    const generation = lifecycle.current;
    lock.current = true;
    setBusy(true);
    setError('');
    setErrorOnTurn(sending);
    setNotice('');
    try { await operation(); }
    catch (cause) {
      if (isCurrent(generation)) {
        const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
        setError(chatErrorLabel(typeof code === 'string' ? code : undefined, t)
          ?? t('Not completed. Saved replies are kept.', 'Chưa hoàn tất. Phản hồi đã lưu vẫn được giữ.'));
      }
    } finally {
      if (isCurrent(generation)) {
        lock.current = false;
        setBusy(false);
        await load();
      }
    }
  };

  /** Rechecks the attached document version/index; shows `copy` and returns false when it is not usable. */
  const documentReady = async (rag: ChatRagSelection | undefined, generation: number, copy: readonly [string, string]) => {
    if (rag && canAskDocument && !await canAskDocument(rag)) {
      if (isCurrent(generation)) setError(t(...copy));
      return false;
    }
    return isCurrent(generation);
  };
  const beforeSending = ['Prepare the attached document before sending.', 'Hãy chuẩn bị tài liệu đính kèm trước khi gửi.'] as const;

  /**
   * Asks for consent for exactly this turn, then hands the consent to `deliver` (send now or store
   * approval for the offline queue). The document is rechecked on both sides of the consent prompt,
   * because the user can edit or delete it while the dialog is open.
   */
  const withConsent = async (turn: ChatTurn, id: string, deliver: (consent: ChatConsent) => Promise<unknown>, direct = false) => {
    if (!requestConsent) return;
    const generation = lifecycle.current;
    if (!await documentReady(turn.rag, generation, beforeSending)) return;
    const consent = direct ? await requestConsent(id, { ...turn }, { directTextSend: true }) : await requestConsent(id, { ...turn });
    if (!isCurrent(generation) || !consent) return;
    if (!await documentReady(turn.rag, generation, beforeSending)) return;
    await deliver(consent);
  };

  const queue = async () => {
    if (selectedId && !selected) return;
    if (!submission.valid) { setFieldError(true); return; }
    const generation = lifecycle.current;
    if (currentRag && canAskDocument && !await canAskDocument(currentRag)) {
      if (!isCurrent(generation)) return;
      // Hosts without preparation keep the previous contract: never silently fall back to ordinary chat.
      if (!onPrepareDocument) throw new Error('DOCUMENT_NOT_READY');
      setPreparing(true);
      let ready = false;
      try { ready = await onPrepareDocument(cloneSelection(currentRag)); }
      finally { if (isCurrent(generation)) setPreparing(false); }
      // Not prepared (declined, cancelled or failed): keep the question as typed and create no turn.
      if (!ready || !isCurrent(generation)) return;
    }
    if (!isCurrent(generation)) return;
    const conversation = selected ?? await service.create();
    if (!isCurrent(generation)) return;
    if (!selected) {
      updateComposer(conversation.id, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
      updateComposer(null, { text: '' }); setSelection({ service, id: conversation.id });
    }
    const turn = await service.queue(conversation.id, submission.submitted, currentRag ? cloneSelection(currentRag) : undefined,
      selected?.revision, calendarMode ? message : undefined);
    if (isCurrent(generation)) {
      setSelection({ service, id: conversation.id });
      updateComposer(conversation.id, { text: '', calendar: calendarMode, ...(currentRag ? { rag: currentRag } : {}) });
      if (!selected) updateComposer(null, { text: '' });
      await send(turn, conversation.id, !calendarMode && !turn.rag);
    }
  };

  const send = async (turn: ChatTurn, id = selected?.id, direct = false) => {
    if (!id) return;
    await withConsent(turn, id, consent => service.send(id, turn.id, consent), direct);
  };

  /** Explicit user retry of the latest unanswered question: same text, same conversation, new consent. */
  const resend = async (turn: ChatTurn) => {
    if (!selected) return;
    const id = selected.id;
    if (turn.status === 'queued') return send(turn, id);
    const again = await service.retry(id, turn.id);
    await send(again, id, !again.rag);
  };

  const reviewProposal = (proposal: ChatToolProposal) => void run(async () => {
    if (!onReviewToolProposal) return;
    const generation = lifecycle.current;
    try { await onReviewToolProposal({ ...proposal, arguments: { ...proposal.arguments } }); }
    catch (cause) {
      if (isCurrent(generation)) setError(proposalErrorLabel(cause, t));
    }
  });

  const confirmDelete = (id: string) => {
    if (busy) return;
    const wasSelected = selectedId === id;
    const generation = lifecycle.current;
    const selectionVersion = selectionGeneration.current;
    Alert.alert(t('Delete conversation?', 'Xóa cuộc trò chuyện?'),
      t('Removes it from this device. Cannot be undone.', 'Xóa khỏi máy này, không hoàn tác được.'), [
        { text: t('Cancel', 'Hủy'), style: 'cancel' },
        { text: t('Delete', 'Xóa'), style: 'destructive', onPress: () => {
          if (!isCurrent(generation) ||
            selectionGeneration.current !== selectionVersion || (wasSelected && selectedIdRef.current !== id)) return;
          void run(async () => {
            await service.delete(id);
            if (isCurrent(generation)) {
              if (wasSelected) {
                selectionGeneration.current += 1;
                updateComposer(null, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
                setSelection(null);
              }
              setDrafts((previous) => {
                if (previous.service !== service) return previous;
                const values = new Map(previous.values); values.delete(id);
                return { service, values };
              });
              setNotice(t('Conversation deleted.', 'Đã xóa cuộc trò chuyện.'));
            }
          });
        } },
      ]);
  };

  const documentName = (rag?: ChatRagSelection) => rag?.name
    ?? (rag && currentRag?.documentId === rag.documentId ? currentRag.name : undefined) ?? t('Document', 'Tài liệu');
  const answerActions = (turn: ChatTurn) => !!copyText || (!!onReportAnswer && canReport(turn.status));
  const copyAnswer = (turn: ChatTurn) => void run(async () => {
    if (!copyText) return;
    const generation = lifecycle.current;
    try {
      await copyText(turn.answer);
      if (isCurrent(generation)) setNotice(t('Copied.', 'Đã sao chép.'));
    } catch {
      if (isCurrent(generation)) setError(t('Could not copy. Try again.', 'Không sao chép được, hãy thử lại.'));
    }
  });
  const renderSpan = (span: MarkdownSpan, key: number, turn: ChatTurn) => span.kind === 'citation'
    ? <Text key={key} accessibilityRole="link" style={{ color: theme.colors.primary, textDecorationLine: 'underline' }}
      onPress={onOpenCitation && turn.rag ? () => onOpenCitation(cloneSelection(turn.rag!), { ...span.source }) : undefined}>
      {` [${span.label}]`}
    </Text>
    : <Text key={key} style={{
      ...(span.bold ? { fontFamily: 'BeVietnamPro-Bold', fontWeight: 'normal' as const } : {}),
      ...(span.italic ? { fontStyle: 'italic' as const } : {}),
      ...(span.code ? { fontFamily: Platform.OS === 'android' ? 'monospace' : 'Menlo', backgroundColor: theme.colors.surfaceVariant } : {}),
    }}>{span.text}</Text>;
  const responding = sending || !!selected?.turns.some((turn) => turn.status === 'streaming');
  const stopAnswering = () => {
    service.cancel(selectedId ?? undefined);
    onCancelPreparation?.();
  };

  const closeHistory = () => { setHistoryOpen(false); setRowMenu(null); setHistoryEdit(null); setProjectName(null); };
  const projects = [...new Set([...savedProjects, ...conversations.flatMap(chat => chat.project ? [chat.project] : [])])];
  const historySections = [
    { title: t('Pinned', 'Đã ghim'), items: conversations.filter(chat => chat.pinned) },
    ...projects.map(project => ({ title: project, items: conversations.filter(chat => !chat.pinned && chat.project === project) })),
    { title: t('Recent conversations', 'Gần đây'), items: conversations.filter(chat => !chat.pinned && !chat.project) },
  ];

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }}
    behavior="padding" keyboardVerticalOffset={Platform.OS === 'android' ? insets.top : 0}>
    <ScreenHeader title={t('Chat', 'Trò chuyện')} leading={
      <IconButton icon="menu" accessibilityLabel={t('Chat history', 'Lịch sử trò chuyện')}
        onPress={() => { Keyboard.dismiss(); setHistoryOpen(true); const generation = lifecycle.current; void service.listProjects?.().then(values => { if (isCurrent(generation)) setSavedProjects(values); }).catch(() => {}); }} style={{ width: 48, height: 48, margin: 0 }} />
    } />
    <View style={{ flex: 1, overflow: 'hidden', borderBottomLeftRadius: 22, borderBottomRightRadius: 22,
      backgroundColor: theme.colors.surface, borderBottomWidth: 1, borderColor: theme.colors.outlineVariant }}>
    {busy && <ProgressBar indeterminate accessibilityRole="progressbar" accessibilityLabel={t('Working', 'Đang xử lý')} />}
    <ScrollView ref={transcript} style={{ flex: 1 }} keyboardShouldPersistTaps="handled"
      onScroll={({ nativeEvent }) => {
        const { contentOffset, contentSize, layoutMeasurement } = nativeEvent;
        followTranscript.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 96;
      }}
      onContentSizeChange={() => { if (followTranscript.current) transcript.current?.scrollToEnd({ animated: false }); }}
      scrollEventThrottle={32} contentContainerStyle={{ flexGrow: 1, padding: 12, paddingLeft: insets.left + 12, paddingRight: insets.right + 12, gap: 16, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      {!requestConsent && <Text>{t('AI is not connected yet.', 'Chưa kết nối AI.')}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && !(errorOnTurn && unfinishedLast) && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void load()}>{t('Reload', 'Tải lại')}</Button>
      </View>}
      {!selected?.turns.length && <View style={{ flexGrow: 1, justifyContent: 'center', paddingVertical: 20, gap: 12, alignItems: 'center' }}>
        <View accessible={false} importantForAccessibility="no-hide-descendants"
          style={{ width: 180, height: 180, marginBottom: 8 }}>
          <Image source={require('../../../../assets/chat/clay-robot.png')} accessible={false}
            resizeMode="contain" style={{ width: 180, height: 180 }} />
        </View>
        <Text accessibilityRole="header" variant="headlineSmall" style={{ textAlign: 'center' }}>{t('How can I help?', 'Bạn muốn mình giúp gì?')}</Text>
      </View>}
      {selected?.turns.map((turn) => <View key={turn.id} style={{ gap: 10 }}>
        <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.primaryContainer,
          alignSelf: 'flex-end', maxWidth: '95%', borderRadius: 22, borderBottomRightRadius: 7, padding: 14, gap: 8 }}>
          {turn.rag && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%',
            paddingVertical: 4, paddingHorizontal: 10, borderRadius: 12, backgroundColor: theme.colors.surface }}>
            <Icon source="file-document-outline" size={16} color={theme.colors.primary} />
            <Text variant="labelMedium" numberOfLines={1} style={{ flexShrink: 1 }}>{documentName(turn.rag)}</Text>
          </View>}
          <Text selectable style={{ color: theme.colors.onPrimaryContainer }}>{displayPrompt(turn.prompt).text}</Text>
        </View>
        {!!turn.answer && <>
          <Pressable disabled={!answerActions(turn)} onLongPress={() => setAnswerMenu(previous => previous === turn.id ? null : turn.id)}
            accessibilityHint={answerActions(turn) ? t('Long press for answer options', 'Nhấn giữ để xem tùy chọn câu trả lời') : undefined}
            accessibilityActions={answerActions(turn) ? [{ name: 'longpress', label: t('Answer options', 'Tùy chọn câu trả lời') }] : undefined}
            onAccessibilityAction={() => setAnswerMenu(previous => previous === turn.id ? null : turn.id)}
            style={{ ...surfaceDepth(theme.dark, 'card'), alignSelf: 'flex-start', maxWidth: '95%', borderRadius: 22, borderBottomLeftRadius: 7,
              backgroundColor: theme.colors.surface, padding: 16 }}>
            {/* Native Text only: Markdown is reduced to bold/italic/list lines; no HTML, links, images or script run. */}
            <Text>
              {markdownAnswer(turn.answer, turn.citations, (page) => t(`p. ${page}`, `tr. ${page}`)).map((line, index) => <Text key={index}>
                {index > 0 ? '\n' : ''}{'   '.repeat(line.indent ?? 0)}{line.prefix ?? ''}
                {line.spans.map((span, spanIndex) => renderSpan(span, spanIndex, turn))}
              </Text>)}
            </Text>
          </Pressable>
          {answerMenu === turn.id && <View accessibilityRole="menu" style={{ ...surfaceDepth(theme.dark, 'control'), alignSelf: 'flex-start', minWidth: 200,
            borderRadius: 16, paddingVertical: 4, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
            {copyText && <List.Item accessibilityRole="menuitem" title={t('Copy', 'Sao chép')} titleStyle={{ color: theme.colors.onSurface }}
              left={props => <List.Icon {...props} color={theme.colors.primary} icon="content-copy" />} disabled={busy}
              onPress={() => { setAnswerMenu(null); copyAnswer(turn); }} />}
            {onReportAnswer && canReport(turn.status) && <List.Item accessibilityRole="menuitem" title={t('Report answer', 'Báo cáo câu trả lời')}
              titleStyle={{ color: theme.colors.onSurface }} left={props => <List.Icon {...props} color={theme.colors.error} icon="flag-outline" />}
              disabled={busy} onPress={() => { setAnswerMenu(null); onReportAnswer({ ...turn }); }} />}
          </View>}
          {copyText && <IconButton icon="content-copy" size={18} accessibilityLabel={t('Copy', 'Sao chép')} disabled={busy}
            style={{ width: 48, height: 48, margin: 0, marginTop: -6 }} onPress={() => copyAnswer(turn)} />}
        </>}
        {turn.sourceStatus === 'insufficient_sources' && <Text accessibilityLiveRegion="polite">
          {t('The document does not have enough information to answer.', 'Tài liệu không đủ thông tin để trả lời.')}
        </Text>}
        {turn.status === 'complete' && turn.sourceStatus === 'ok' && !turn.citations?.length && <Text>
          {t('No source cited. Check before relying on it.', 'Không có nguồn trích dẫn, hãy kiểm tra lại.')}
        </Text>}
        {!!turn.citations?.length && turn.rag && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {turn.citations.map((source) => <Pressable key={source.chunkId} accessibilityRole="button" disabled={!onOpenCitation}
            accessibilityLabel={t(`Open ${documentName(turn.rag)}, page ${source.page}`, `Mở ${documentName(turn.rag)}, trang ${source.page}`)}
            onPress={() => onOpenCitation?.(cloneSelection(turn.rag!), { ...source })}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 40, maxWidth: '100%', paddingHorizontal: 12, borderRadius: 20,
              backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
            <Icon source="file-document-outline" size={16} color={theme.colors.primary} />
            <Text variant="labelMedium" numberOfLines={1} style={{ flexShrink: 1 }}>
              {`${documentName(turn.rag)} · ${t(`p. ${source.page}`, `tr. ${source.page}`)}`}
            </Text>
          </Pressable>)}
        </View>}
        {!!turn.toolProposals?.length && <View style={{ gap: 8 }}>
          <Text variant="labelLarge">{t('Suggestions awaiting review', 'Đề xuất chờ xem lại')}</Text>
          {turn.toolProposals.map((proposal) => <View key={proposal.callId} style={{ ...surfaceDepth(theme.dark, 'card'),
            backgroundColor: theme.colors.surfaceVariant, padding: 10, borderRadius: 16 }}>
            <Button icon={proposal.name === 'propose_calendar_draft' ? 'calendar-plus' : undefined} mode="contained-tonal"
              contentStyle={{ minHeight: 48 }} disabled={busy || !onReviewToolProposal} onPress={() => reviewProposal(proposal)}>
              {proposalLabel(proposal.name, t)}
            </Button>
          </View>)}
        </View>}
        {turn.status !== 'complete' && turn.status !== 'queued' && !canAskAgain(turn.status) &&
          <Text accessibilityLiveRegion="polite">{turnStatusLabel(turn.status, t)}</Text>}
        {canAskAgain(turn.status) && <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 2, maxWidth: '100%' }}>
          {/* One short line with the reason, like a message app. Retry resends this same question in place. */}
          <Icon source={turn.status === 'cancelled' ? 'cancel' : 'alert-circle-outline'} size={16}
            color={turn.status === 'cancelled' ? theme.colors.onSurfaceVariant : theme.colors.error} />
          <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, marginLeft: 4, fontSize: 13, lineHeight: 18,
            color: turn.status === 'cancelled' ? theme.colors.onSurfaceVariant : theme.colors.error }}>
            {(turn.status !== 'cancelled' && chatErrorLabel(turn.errorCode, t)) || turnStatusLabel(turn.status, t)}
          </Text>
          {turn.id === selected.turns.at(-1)?.id && <IconButton icon="refresh" size={20} iconColor={theme.colors.primary}
            style={{ margin: 0, width: 44, height: 44 }} accessibilityLabel={t('Try sending again', 'Gửi lại')}
            disabled={busy || !requestConsent} onPress={() => void run(() => resend(turn), true)} />}
        </View>}
        {turn.status === 'queued' && <View style={{ flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: 2, maxWidth: '100%' }}>
          {/* One compact line, like a message that has not left the phone. Retrying is the explicit send (BR-08). */}
          <Icon source={turn.approval ? 'cloud-clock-outline' : 'alert-circle-outline'} size={16}
            color={turn.approval ? theme.colors.onSurfaceVariant : theme.colors.error} />
          <Text accessibilityLiveRegion="polite" style={{ flexShrink: 1, marginLeft: 4, fontSize: 13, lineHeight: 18,
            color: turn.approval ? theme.colors.onSurfaceVariant : theme.colors.error }}>
            {turn.approval ? t('Will send when connected.', 'Sẽ gửi khi có kết nối.') : t('Not sent. Check your connection.', 'Chưa gửi được. Kiểm tra kết nối.')}
          </Text>
          {!turn.approval && <IconButton icon="refresh" size={20} iconColor={theme.colors.primary} style={{ margin: 0, width: 44, height: 44 }}
            accessibilityLabel={t('Try sending again', 'Gửi lại')} disabled={busy || !requestConsent}
            onPress={() => void run(() => resend(turn), true)} />}
          <IconButton icon="close" size={20} iconColor={theme.colors.onSurfaceVariant} style={{ margin: 0, width: 44, height: 44 }}
            accessibilityLabel={t('Remove unsent question', 'Xóa câu hỏi chưa gửi')} disabled={busy}
            onPress={() => void run(() => service.cancelQueued(selected.id, turn.id))} />
        </View>}
      </View>)}
    </ScrollView>
    <View style={{ width: '100%', maxWidth: 720, alignSelf: 'center', gap: 6,
      paddingLeft: insets.left + 4, paddingRight: insets.right + 4, paddingTop: 8, paddingBottom: 6 }}>
      {(fieldError || submission.nearLimit) && <HelperText type={fieldError ? 'error' : 'info'} visible>
        {fieldError
          ? t(`Enter 1–${showCount(submission.limit)} characters.`, `Nhập từ 1–${showCount(submission.limit)} ký tự.`)
          : `${showCount(submission.length)}/${showCount(submission.limit)}`}
      </HelperText>}
      {toolsOpen && <View accessibilityRole="menu" style={{ ...surfaceDepth(theme.dark, 'control'), marginBottom: 4, borderRadius: 16,
        paddingVertical: 4, backgroundColor: theme.colors.surface, borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
        {onChooseAttachment && <>
          <List.Item title={t('Choose a device file', 'Chọn tệp từ thiết bị')} titleStyle={{ color: theme.colors.onSurface }}
            left={props => <List.Icon {...props} color={theme.colors.primary} icon="file-upload-outline" />}
            accessibilityRole="button" disabled={!canPickDeviceFile} onPress={() => { setToolsOpen(false); onChooseAttachment('device'); }} />
          <List.Item title={t('Choose a Lens document', 'Dùng tài liệu trong Lens')} titleStyle={{ color: theme.colors.onSurface }}
            left={props => <List.Icon {...props} color={folderAmber} icon="folder-outline" />}
            accessibilityRole="button" onPress={() => { setToolsOpen(false); onChooseAttachment('library'); }} />
        </>}
        <List.Item title={t('Create calendar event', 'Tạo lịch')} titleStyle={{ color: theme.colors.onSurface }}
          left={props => <List.Icon {...props} color={calendarBlue} icon="calendar-plus" />}
          accessibilityRole="button" onPress={() => { updateComposer(selectedId, { ...composer, text: prompt, calendar: true }); setToolsOpen(false); }} />
      </View>}
      <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant,
        borderWidth: 1, borderRadius: 26, padding: 4 }}>
        {currentRag && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, alignSelf: 'flex-start', maxWidth: '100%',
          marginLeft: 8, marginTop: 4, paddingLeft: 10, borderRadius: 18, backgroundColor: theme.colors.surfaceVariant }}>
          {preparing
            ? <ActivityIndicator size="small" color={theme.colors.primary} accessibilityLabel={t(`Preparing ${documentName(currentRag)}`, `Đang chuẩn bị ${documentName(currentRag)}`)} />
            : <Icon source="file-document-outline" size={18} color={theme.colors.primary} />}
          <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.colors.onSurface, ...theme.fonts.labelLarge }}>{documentName(currentRag)}</Text>
          <IconButton icon="close" accessibilityLabel={t('Ask without document', 'Gỡ tài liệu đính kèm')}
            disabled={busy} style={{ width: 40, height: 40, margin: 0 }} onPress={() => {
              updateComposer(selectedId, { text: prompt, calendar: composer?.calendar });
              onClearRagSelection?.();
            }} />
        </View>}
        {calendarMode && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: 13 }}>
          <Icon source="calendar-plus" size={18} color={calendarBlue} />
          <Text style={{ flex: 1, color: calendarBlue, fontWeight: '600' }}>{t('Create event', 'Tạo lịch')}</Text>
          <IconButton icon="close" accessibilityLabel={t('Exit calendar mode', 'Thoát chế độ tạo lịch')}
            disabled={busy} style={{ width: 48, height: 48, margin: 0 }}
            onPress={() => updateComposer(selectedId, { ...composer, calendar: false, text: message })} />
        </View>}
        <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4 }}>
        <IconButton icon="plus" accessibilityLabel={t('Chat tools', 'Công cụ trò chuyện')} accessibilityState={{ expanded: toolsOpen }} disabled={busy}
          onPress={() => { Keyboard.dismiss(); setToolsOpen(value => !value); }} style={{ width: 48, height: 48, margin: 0 }} />
        <NativeTextInput accessibilityLabel={t('Question', 'Câu hỏi')} placeholder={calendarMode ? t('Enter event details', 'Nhập thông tin lịch') : t('Message Lens', 'Nhắn cho Lens')}
          placeholderTextColor={theme.colors.onSurfaceVariant} style={{ flex: 1, minWidth: 0, minHeight: 48, maxHeight: 110,
            paddingVertical: 12, ...theme.fonts.bodyLarge, color: theme.colors.onSurface }}
          multiline value={prompt} editable={!busy && !!composer} onFocus={() => setToolsOpen(false)} onChangeText={(text) => { updateComposer(selectedId, { ...composer, text }); setFieldError(false); }} />
        {responding
          ? <IconButton icon="stop" mode="contained" containerColor={theme.colors.primary} iconColor={theme.colors.onPrimary}
            accessibilityLabel={t('Stop answering', 'Dừng trả lời')} style={{ width: 48, height: 48, margin: 0 }} onPress={stopAnswering} />
          : <IconButton icon="arrow-up" mode="contained" containerColor={theme.colors.primary} iconColor={theme.colors.onPrimary}
            accessibilityLabel={t('Send message', 'Gửi tin nhắn')} style={{ width: 48, height: 48, margin: 0 }}
            disabled={!message || busy || !composer || (!!selectedId && !selected) || !!selected?.turns.some(turn => turn.status === 'queued')}
            onPress={() => {
              followTranscript.current = true; Keyboard.dismiss();
              const generation = lifecycle.current;
              setSending(true);
              void run(queue, true).finally(() => { if (isCurrent(generation)) setSending(false); });
            }} />}
        </View>
      </View>
    </View>
    </View>
    {historyOpen && <Modal transparent visible animationType="none" onRequestClose={() => { if (projectName !== null) { if (!busy) setProjectName(null); } else closeHistory(); }}>
      <View style={{ flex: 1, flexDirection: 'row', backgroundColor: 'rgba(0,0,0,0.42)' }}>
        <View accessibilityViewIsModal={projectName === null} accessibilityElementsHidden={projectName !== null} importantForAccessibility={projectName !== null ? 'no-hide-descendants' : 'auto'} style={{ width: '78%', maxWidth: 320, backgroundColor: theme.colors.surface,
          paddingTop: insets.top + 16, paddingBottom: insets.bottom + 8, paddingHorizontal: 14, gap: 10 }}>
          <ScrollView contentContainerStyle={{ gap: 12 }} keyboardShouldPersistTaps="handled">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        <Text accessibilityRole="header" variant="titleMedium" style={{ flex: 1 }}>{t('Chat history', 'Lịch sử trò chuyện')}</Text>
        <IconButton icon="close" accessibilityLabel={t('Close history', 'Đóng lịch sử')} style={{ margin: 0 }} onPress={closeHistory} />
      </View>
      <Button icon="pencil-outline" style={{ alignSelf: 'flex-start' }} contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
        const generation = lifecycle.current;
        const conversation = await service.create();
        if (isCurrent(generation)) {
          selectionGeneration.current += 1;
          followTranscript.current = true;
          setSelection({ service, id: conversation.id });
          setHistoryOpen(false);
        }
      })}>{t('New conversation', 'Cuộc trò chuyện mới')}</Button>
      <Button icon="folder-outline" style={{ alignSelf: 'flex-start' }} contentStyle={{ minHeight: 48 }}
        onPress={() => { setError(''); setProjectName(''); }}>{t('New project', 'Tạo dự án')}</Button>
      {!!error && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{error}</Text>}
      {conversations.length === 0 && <ClayEmptyState compact kind="assistant" title={t('No chats yet.', 'Chưa có cuộc trò chuyện.')}
        description={t('Start a new chat above.', 'Bắt đầu bằng cuộc trò chuyện mới ở trên.')} />}
      {historySections.map((section, index) => (section.items.length > 0 || index > 0 && index <= projects.length) && <View key={index} style={{ gap: 2 }}>
        <Text variant="labelMedium" style={{ color: theme.colors.onSurfaceVariant, paddingHorizontal: 6, paddingVertical: 6 }}>{section.title}</Text>
        {section.items.map(conversation => {
          const title = conversation.title || t('Untitled conversation', 'Cuộc trò chuyện mới');
          return <View key={conversation.id}>
            <View style={{ flexDirection: 'row', alignItems: 'center', borderRadius: 10,
              backgroundColor: conversation.id === selectedId ? theme.colors.surfaceVariant : 'transparent' }}>
              <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ selected: conversation.id === selectedId }}
                disabled={busy} style={{ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 6, justifyContent: 'center' }} onPress={() => {
                  selectionGeneration.current += 1;
                  followTranscript.current = true;
                  setSelection({ service, id: conversation.id });
                  closeHistory();
                }}>
                <View style={{ overflow: 'hidden', justifyContent: 'center' }}>
                  <Text numberOfLines={1} ellipsizeMode="clip">{title}</Text>
                  <View pointerEvents="none" accessible={false} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 22 }}>
                    <Svg width="100%" height="100%">
                      <Defs><LinearGradient id="titleFade" x1="0%" y1="0%" x2="100%" y2="0%">
                        <Stop offset="0%" stopColor={conversation.id === selectedId ? theme.colors.surfaceVariant : theme.colors.surface} stopOpacity={0} />
                        <Stop offset="100%" stopColor={conversation.id === selectedId ? theme.colors.surfaceVariant : theme.colors.surface} />
                      </LinearGradient></Defs>
                      <Rect width="100%" height="100%" fill="url(#titleFade)" />
                    </Svg>
                  </View>
                </View>
              </Pressable>
              <IconButton icon={conversation.pinned ? 'pin-off' : 'pin'} iconColor={conversation.pinned ? theme.colors.primary : theme.colors.onSurfaceVariant}
                size={18} style={{ margin: 0 }} disabled={busy} accessibilityLabel={conversation.pinned ? t('Unpin conversation', 'Bỏ ghim') : t('Pin conversation', 'Ghim cuộc trò chuyện')}
                onPress={() => void run(() => service.organize(conversation.id, { pinned: !conversation.pinned }))} />
              <IconButton icon="dots-vertical" size={19} style={{ margin: 0 }} disabled={busy}
                accessibilityLabel={t('Conversation options', 'Tùy chọn cuộc trò chuyện')} accessibilityState={{ expanded: rowMenu === conversation.id }}
                onPress={() => setRowMenu(previous => previous === conversation.id ? null : conversation.id)} />
            </View>
            {rowMenu === conversation.id && <View style={{ backgroundColor: theme.colors.surfaceVariant, borderRadius: 12, padding: 4 }}>
              <List.Item accessibilityRole="button" title={t('Rename', 'Đổi tên')} onPress={() => {
                setRowMenu(null); setHistoryEdit({ id: conversation.id, kind: 'title', text: conversation.title });
              }} />
              <List.Item accessibilityRole="button" title={t('Move to project', 'Chuyển vào dự án')} onPress={() => {
                setRowMenu(null); setHistoryEdit({ id: conversation.id, kind: 'project', text: conversation.project ?? '' });
              }} />
              <List.Item accessibilityRole="button" title={t('Delete conversation', 'Xóa cuộc trò chuyện')} titleStyle={{ color: theme.colors.error }}
                onPress={() => { setRowMenu(null); confirmDelete(conversation.id); }} />
            </View>}
          </View>;
        })}
      </View>)}
      {historyEdit && <View style={{ backgroundColor: theme.colors.surfaceVariant, borderRadius: 14, padding: 8, gap: 6 }}>
        <Text variant="labelLarge">{historyEdit.kind === 'title' ? t('Rename', 'Đổi tên') : t('Project', 'Dự án')}</Text>
        {historyEdit.kind === 'project' && projects.map(project => <Button key={project} onPress={() => {
          setHistoryEdit({ ...historyEdit, text: project });
        }}>{project}</Button>)}
        <NativeTextInput accessibilityLabel={historyEdit.kind === 'title' ? t('Conversation name', 'Tên cuộc trò chuyện') : t('Project name', 'Tên dự án')}
          placeholder={historyEdit.kind === 'title' ? t('Conversation name', 'Tên cuộc trò chuyện') : t('Project name', 'Tên dự án')}
          placeholderTextColor={theme.colors.onSurfaceVariant} style={{ ...theme.fonts.bodyMedium, color: theme.colors.onSurface, padding: 8 }}
          maxLength={historyEdit.kind === 'title' ? 80 : 60} value={historyEdit.text}
          onChangeText={value => setHistoryEdit(previous => previous ? { ...previous, text: value } : null)} />
        <Button disabled={busy || !historyEdit.text.trim()} onPress={() => void run(async () => {
          const generation = lifecycle.current;
          await service.organize(historyEdit.id, historyEdit.kind === 'title' ? { title: historyEdit.text } : { project: historyEdit.text });
          if (isCurrent(generation)) setHistoryEdit(null);
        })}>{t('Save', 'Lưu')}</Button>
        {historyEdit.kind === 'project' && <Button disabled={busy} onPress={() => void run(async () => {
          const generation = lifecycle.current;
          await service.organize(historyEdit.id, { project: null });
          if (isCurrent(generation)) setHistoryEdit(null);
        })}>{t('Remove from project', 'Đưa ra khỏi dự án')}</Button>}
        <Button disabled={busy} onPress={() => setHistoryEdit(null)}>{t('Cancel', 'Hủy')}</Button>
      </View>}
      {!!prompt && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !composer || (!!selectedId && !selected) || draftSaved || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => { setHistoryOpen(false); void run(async () => {
        if (!prompt.trim() || prompt.length > CHAT_LIMITS.promptChars) { setFieldError(true); return; }
        const generation = lifecycle.current;
        const conversation = selected ?? await service.create();
        if (!isCurrent(generation)) return;
        if (!selected) {
          updateComposer(conversation.id, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
          updateComposer(null, { text: '' }); setSelection({ service, id: conversation.id });
        }
        await service.saveDraft(conversation.id, prompt, currentRag, selected?.revision);
        if (isCurrent(generation)) {
          updateComposer(conversation.id, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
          if (!selected) updateComposer(null, { text: '' });
          setSelection({ service, id: conversation.id });
          setNotice(t('Draft saved.', 'Đã lưu nháp.'));
        }
      }); }}>{t('Save draft', 'Lưu nháp')}</Button>}
      {savedDraft && !draftSaved && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
        updateComposer(selectedId, { text: savedDraft.text, ...(savedDraft.rag ? { rag: savedDraft.rag } : {}) });
        setHistoryOpen(false); setFieldError(false);
      }}>{t('Restore draft', 'Khôi phục nháp')}</Button>}
      {savedDraft && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => { setHistoryOpen(false); void run(async () => {
        const generation = lifecycle.current;
        await service.discardDraft(selected.id, selected.revision);
        if (isCurrent(generation)) {
          updateComposer(selected.id, { text: '' }); setNotice(t('Draft deleted.', 'Đã xóa nháp.'));
        }
      }); }}>{t('Delete draft', 'Xóa nháp')}</Button>}
          </ScrollView>

        </View>
        <Pressable accessible={false} style={{ flex: 1 }} onPress={closeHistory} />
        {projectName !== null && <KeyboardSafeDialog visible inline busy={busy} onClose={() => setProjectName(null)} actions={
          <>
            <Button disabled={busy} onPress={() => setProjectName(null)}>{t('Cancel', 'Hủy')}</Button>
            <Button mode="contained" loading={busy} disabled={busy || !projectName.trim()} onPress={() => void run(async () => {
              const generation = lifecycle.current;
              await service.createProject(projectName);
              const values = await service.listProjects();
              if (isCurrent(generation)) {
                setSavedProjects(values);
                setProjectName(null);
              }
            })}>{t('Create project', 'Lưu dự án')}</Button>
          </>
        }>
          <Text accessibilityRole="header" variant="titleLarge">{t('New project', 'Tạo dự án')}</Text>
          <TextInput mode="outlined" label={t('Project name', 'Tên dự án')} accessibilityLabel={t('New project name', 'Tên dự án mới')}
            maxLength={60} value={projectName} onChangeText={setProjectName} disabled={busy} />
          {!!error && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{error}</Text>}
        </KeyboardSafeDialog>}
      </View>
    </Modal>}
  </KeyboardAvoidingView>;
}
