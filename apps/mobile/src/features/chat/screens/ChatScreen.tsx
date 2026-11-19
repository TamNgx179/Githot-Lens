import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Keyboard, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, TextInput as NativeTextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HelperText, Icon, IconButton, List, ProgressBar, Text, useTheme } from 'react-native-paper';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { KeyboardSafeDialog } from '../../../shared/components/KeyboardSafeDialog';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ChatService } from '../services/chat-service';
import { segmentAnswer } from '../services/citation-display';
import { chatErrorLabel } from '../services/chat-error-copy';
import type { ChatConsent, ChatRagSelection, ChatSourceRef, ChatToolProposal, ChatTurn, Conversation, ConversationSummary } from '../types/chat.types';

export interface ChatScreenProps {
  service: ChatService;
  /** Root presents disclosure/provider eligibility; null means declined. */
  requestConsent?: (conversationId: string, turn: ChatTurn, options?: { directTextSend: true }) => Promise<ChatConsent | null>;
  /**
   * Document version the next question is about, chosen in Documents and confirmed indexed
   * (RagIndexService.canAsk). Null/undefined means ordinary chat.
   */
  ragSelection?: (ChatRagSelection & { name: string }) | null;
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
  /** Recheck the selected document version/index before queuing or sending a document question. */
  renderAttachmentSetup?: (selection: ChatRagSelection) => ReactNode;
  canAskDocument?: (selection: ChatRagSelection) => Promise<boolean>;
  /** Opens the AI-answer report flow (Phát, reports feature); chat sends nothing itself. */
  onReportAnswer?: (turn: ChatTurn) => void;
}

type Snapshot = { service: ChatService; conversations: ConversationSummary[]; selected: Conversation | null };
type Composer = { text: string; calendar?: boolean; rag?: ChatRagSelection & { name?: string } };
const calendarInstructions = [
  'Help me prepare a calendar draft. Ask for missing details, including whether to use Google Calendar or device calendar, and offer a draft for review.',
  'Giúp tôi chuẩn bị bản nháp lịch. Hỏi thông tin còn thiếu, gồm chọn Google Calendar hay lịch trên máy, rồi đưa bản nháp để tôi xem lại.',
] as const;

function displayPrompt(prompt: string) {
  const header = calendarInstructions.find(line => prompt.startsWith(`${line}\n`));
  return header ? { text: prompt.slice(header.length + 1), calendar: true } : { text: prompt };
}

/** Integration-ready screen. It does not create a transport, credential or database. */
export function ChatScreen({ service, requestConsent, ragSelection, onClearRagSelection, onChooseAttachment, canPickDeviceFile = true, onOpenCitation, onReviewToolProposal, copyText, canAskDocument, onReportAnswer, renderAttachmentSetup }: ChatScreenProps) {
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
  const transcript = useRef<ScrollView>(null);
  const followTranscript = useRef(true);
  const [error, setError] = useState('');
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
  const composer = drafts.service === service ? drafts.values.get(selectedId) : selectedId === null ? { text: '' } : undefined;
  const prompt = composer?.text ?? '';
  const slash = /^\/l(?:ich|ịch)(?:\s|$)/iu;
  const calendarMode = !!composer?.calendar || slash.test(prompt);
  const calendarBlue = theme.dark ? '#9EC5FF' : '#174F96';
  const message = prompt.replace(slash, '').trim();
  const currentRag = composer?.rag;
  const savedDraft = selected?.composerDraft;
  const draftSaved = !!savedDraft && savedDraft.text === prompt &&
    (savedDraft.rag?.documentId ?? null) === (currentRag?.documentId ?? null) && (savedDraft.rag?.version ?? null) === (currentRag?.version ?? null);
  const updateComposer = (id: string | null, value: Composer) => setDrafts((previous) => {
    const values = new Map(previous.service === service ? previous.values : [[null, { text: '' }] as const]);
    values.set(id, { ...value, ...(value.rag ? { rag: { ...value.rag } } : {}) });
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
      values.set(selected.id, { text: saved?.text ?? '', ...(saved?.rag ? { rag: { ...saved.rag } } : {}) });
      return { service, values };
    });
  }, [service, selectedId, selected?.id]);

  const incomingRag = ragSelection ? `${ragSelection.documentId}:${ragSelection.version}:${ragSelection.name}` : '';
  useEffect(() => {
    if (ragSelection) updateComposer(selectedId, { text: prompt, calendar: composer?.calendar, rag: { ...ragSelection } });
  }, [service, incomingRag]);

  const run = async (operation: () => Promise<void>) => {
    if (lock.current) return;
    const generation = lifecycle.current;
    lock.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try { await operation(); }
    catch (cause) {
      if (alive.current && lifecycle.current === generation && currentService.current === service) {
        const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
        setError(chatErrorLabel(typeof code === 'string' ? code : undefined, t)
          ?? t('Not completed. Saved replies are kept.', 'Chưa hoàn tất. Phản hồi đã lưu vẫn được giữ.'));
      }
    } finally {
      if (alive.current && lifecycle.current === generation && currentService.current === service) {
        lock.current = false;
        setBusy(false);
        await load();
      }
    }
  };

  const queue = async () => {
    if (selectedId && !selected) return;
    const submitted = calendarMode
      ? `${t(...calendarInstructions)}\n${message}`
      : prompt;
    if (!message || submitted.length > 12_000) { setFieldError(true); return; }
    const generation = lifecycle.current;
    if (currentRag && canAskDocument && !await canAskDocument(currentRag)) {
      if (!renderAttachmentSetup) throw new Error('DOCUMENT_NOT_READY');
      setError(t('Prepare the attached document before saving the question.', 'Hãy chuẩn bị tài liệu đính kèm trước khi lưu câu hỏi.'));
      return;
    }
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    const conversation = selected ?? await service.create();
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    if (!selected) {
      updateComposer(conversation.id, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
      updateComposer(null, { text: '' }); setSelection({ service, id: conversation.id });
    }
    const turn = await service.queue(conversation.id, submitted, currentRag ? { documentId: currentRag.documentId, version: currentRag.version } : undefined,
      selected?.revision, calendarMode ? message : undefined);
    if (alive.current && lifecycle.current === generation && currentService.current === service) {
      setSelection({ service, id: conversation.id });
      updateComposer(conversation.id, { text: '', calendar: calendarMode, ...(currentRag ? { rag: currentRag } : {}) });
      if (!selected) updateComposer(null, { text: '' });
      await send(turn, conversation.id, !calendarMode && !turn.rag);
    }
  };

  const send = async (turn: ChatTurn, id = selected?.id, direct = false) => {
    if (!id || !requestConsent) return;
    const generation = lifecycle.current;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) {
      setError(t('Prepare the attached document before sending.', 'Hãy chuẩn bị tài liệu đính kèm trước khi gửi.'));
      return;
    }
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    const consent = direct ? await requestConsent(id, { ...turn }, { directTextSend: true }) : await requestConsent(id, { ...turn });
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service || !consent) return;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) {
      setError(t('Prepare the attached document before sending.', 'Hãy chuẩn bị tài liệu đính kèm trước khi gửi.'));
      return;
    }
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    await service.send(id, turn.id, consent);
  };

  const approve = async (turn: ChatTurn) => {
    if (!selected || !requestConsent) return;
    const generation = lifecycle.current;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) {
      setError(t('Prepare the attached document before sending.', 'Hãy chuẩn bị tài liệu đính kèm trước khi gửi.'));
      return;
    }
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    const consent = await requestConsent(selected.id, { ...turn });
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service || !consent) return;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) {
      setError(t('Prepare the attached document before sending.', 'Hãy chuẩn bị tài liệu đính kèm trước khi gửi.'));
      return;
    }
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    await service.approve(selected.id, turn.id, consent);
  };

  const reviewProposal = (proposal: ChatToolProposal) => void run(async () => {
    if (!onReviewToolProposal) return;
    const generation = lifecycle.current;
    try { await onReviewToolProposal({ ...proposal, arguments: { ...proposal.arguments } }); }
    catch (cause) {
      if (alive.current && lifecycle.current === generation && currentService.current === service) setError(proposalErrorLabel(cause, t));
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
          if (!alive.current || lifecycle.current !== generation || currentService.current !== service ||
            selectionGeneration.current !== selectionVersion || (wasSelected && selectedIdRef.current !== id)) return;
          void run(async () => {
            await service.delete(id);
            if (alive.current && lifecycle.current === generation && currentService.current === service) {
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
        onPress={() => { Keyboard.dismiss(); setHistoryOpen(true); const generation = lifecycle.current; void service.listProjects?.().then(values => { if (alive.current && lifecycle.current === generation && currentService.current === service) setSavedProjects(values); }).catch(() => {}); }} style={{ width: 48, height: 48, margin: 0 }} />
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
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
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
          alignSelf: 'flex-end', maxWidth: '95%', borderRadius: 22, borderBottomRightRadius: 7, padding: 14, gap: 4 }}>
          <Text selectable style={{ color: theme.colors.onPrimaryContainer }}>{displayPrompt(turn.prompt).text}</Text>
        </View>
        {turn.rag && <Text variant="labelMedium">{t(`Document version ${turn.rag.version}`, `Tài liệu bản ${turn.rag.version}`)}</Text>}
        {!!turn.answer && <>
          <View style={{ ...surfaceDepth(theme.dark, 'card'), alignSelf: 'flex-start', maxWidth: '95%', borderRadius: 22, borderBottomLeftRadius: 7,
            backgroundColor: theme.colors.surface, padding: 16 }}>
          {/* Plain Text deliberately does not execute HTML/Markdown or load remote images. */}
          <Text selectable>
            {segmentAnswer(turn.answer, turn.citations, (page) => t(`p. ${page}`, `tr. ${page}`)).map((segment, index) => segment.kind === 'text'
              ? segment.text
              : <Text key={index} accessibilityRole="link" style={{ color: theme.colors.primary, textDecorationLine: 'underline' }}
                onPress={onOpenCitation && turn.rag ? () => onOpenCitation({ ...turn.rag! }, segment.source) : undefined}>
                {` [${segment.label}]`}
              </Text>)}
          </Text>
          </View>
          {copyText && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
            const generation = lifecycle.current;
            try {
              await copyText(turn.answer);
              if (alive.current && lifecycle.current === generation && currentService.current === service) setNotice(t('Copied.', 'Đã sao chép.'));
            } catch {
              if (alive.current && lifecycle.current === generation && currentService.current === service) setError(t('Could not copy. Try again.', 'Không sao chép được, hãy thử lại.'));
            }
          })}>{t('Copy', 'Sao chép')}</Button>}
          {onReportAnswer && (turn.status === 'complete' || turn.status === 'interrupted') && <Button contentStyle={{ minHeight: 48 }} disabled={busy}
            onPress={() => onReportAnswer({ ...turn })}>{t('Report answer', 'Báo cáo câu trả lời')}</Button>}
        </>}
        {turn.sourceStatus === 'insufficient_sources' && <Text accessibilityLiveRegion="polite">
          {t('The document does not have enough information to answer.', 'Tài liệu không đủ thông tin để trả lời.')}
        </Text>}
        {turn.status === 'complete' && turn.sourceStatus === 'ok' && !turn.citations?.length && <Text>
          {t('No source cited. Check before relying on it.', 'Không có nguồn trích dẫn, hãy kiểm tra lại.')}
        </Text>}
        {!!turn.citations?.length && <View style={{ gap: 8 }}>
          <Text variant="labelLarge">{t('Sources', 'Nguồn')}</Text>
          {turn.citations.map((source) => <Button key={source.chunkId} mode="outlined" contentStyle={{ minHeight: 48 }}
            disabled={!onOpenCitation || !turn.rag} onPress={() => onOpenCitation?.({ ...turn.rag! }, source)}>
            {t(`Open page ${source.page}`, `Mở trang ${source.page}`)}
          </Button>)}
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
        {turn.status !== 'complete' && <Text accessibilityLiveRegion="polite">{statusLabel(turn.status, t)}</Text>}
        {(turn.status === 'failed' || turn.status === 'interrupted') && !!chatErrorLabel(turn.errorCode, t) &&
          <Text style={{ color: theme.colors.onSurfaceVariant }}>{chatErrorLabel(turn.errorCode, t)}</Text>}
        {(turn.status === 'failed' || turn.status === 'interrupted' || turn.status === 'cancelled') && <Button mode="outlined" contentStyle={{ minHeight: 48 }}
          disabled={busy || !composer} accessibilityHint={t('Copies this question into the question box. Nothing is sent until you send it.', 'Chép câu hỏi này vào ô nhập. Chưa gửi cho đến khi bạn bấm gửi.')}
          onPress={() => {
            // BR-08: never resend automatically; the user reviews, consents and sends as a new turn.
            setNotice(''); setError('');
            const previous = displayPrompt(turn.prompt);
            if (prompt.trim() && prompt !== previous.text) {
              setError(t('Send or clear the question you are writing first.', 'Hãy gửi hoặc xóa câu hỏi đang soạn trước.'));
              return;
            }
            updateComposer(selectedId, { ...previous, ...(turn.rag ? { rag: { ...turn.rag } } : {}) });
            setNotice(t('Question copied below. Review it, then send.', 'Đã chép câu hỏi xuống ô nhập. Kiểm tra rồi gửi.'));
          }}>{t('Ask again', 'Hỏi lại')}</Button>}
        {turn.status === 'queued' && <View style={{ gap: 8 }}>
          <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || !requestConsent} onPress={() => void run(() => send(turn))}>{t('Review and send', 'Xem lại và gửi')}</Button>
          {turn.approval
            ? <>
              <Text>{t('Will send when online', 'Sẽ gửi khi có mạng')}</Text>
              <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(() => service.revokeApproval(selected.id, turn.id))}>{t('Withdraw approval', 'Rút lại đồng ý')}</Button>
            </>
            : <Button contentStyle={{ minHeight: 48 }} disabled={busy || !requestConsent} onPress={() => void run(() => approve(turn))}>{t('Send when online', 'Gửi khi có mạng')}</Button>}
          <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(() => service.cancelQueued(selected.id, turn.id))}>{t('Cancel question', 'Hủy câu hỏi')}</Button>
        </View>}
        {turn.status === 'streaming' && <Button contentStyle={{ minHeight: 48 }} onPress={() => service.cancel()}>{t('Stop', 'Dừng')}</Button>}
      </View>)}
      {currentRag && renderAttachmentSetup?.(currentRag)}
    </ScrollView>
    <View style={{ width: '100%', maxWidth: 720, alignSelf: 'center', gap: 6,
      paddingLeft: insets.left + 4, paddingRight: insets.right + 4, paddingTop: 8, paddingBottom: 6 }}>
      {(fieldError || prompt.length >= 11_000) && <HelperText type={fieldError ? 'error' : 'info'} visible>{fieldError ? t('Enter 1–12,000 characters.', 'Nhập từ 1–12.000 ký tự.') : t(`${prompt.length}/12,000`, `${prompt.length}/12.000`)}</HelperText>}
      {toolsOpen && <View accessibilityRole="menu" style={{ ...surfaceDepth(theme.dark, 'control'), marginBottom: 4, borderRadius: 16,
        paddingVertical: 4, backgroundColor: theme.dark ? '#523925' : '#EBC39C', borderWidth: 1, borderColor: theme.colors.outlineVariant }}>
        {onChooseAttachment && <>
          <List.Item title={t('Choose a device file', 'Chọn tệp từ thiết bị')} left={props => <List.Icon {...props} color={theme.colors.primary} icon="file-upload-outline" />}
            accessibilityRole="button" disabled={!canPickDeviceFile} onPress={() => { setToolsOpen(false); onChooseAttachment('device'); }} />
          <List.Item title={t('Choose a Lens document', 'Dùng tài liệu trong Lens')} left={props => <List.Icon {...props} color={theme.colors.primary} icon="folder-outline" />}
            accessibilityRole="button" onPress={() => { setToolsOpen(false); onChooseAttachment('library'); }} />
        </>}
        <List.Item title={t('Create calendar event', 'Tạo lịch')} left={props => <List.Icon {...props} color={theme.colors.primary} icon="calendar-plus" />}
          accessibilityRole="button" onPress={() => { updateComposer(selectedId, { ...composer, text: prompt, calendar: true }); setToolsOpen(false); }} />
      </View>}
      <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, borderColor: theme.colors.outlineVariant,
        borderWidth: 1, borderRadius: 26, padding: 4 }}>
        {currentRag && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 7, paddingLeft: 13 }}>
          <Icon source="file-document-outline" size={18} color={calendarBlue} />
          <Text numberOfLines={1} style={{ flex: 1, color: calendarBlue, fontWeight: '600' }}>{currentRag.name ?? currentRag.documentId}</Text>
          <IconButton icon="close" accessibilityLabel={t('Ask without document', 'Gỡ tài liệu đính kèm')}
            disabled={busy} style={{ width: 48, height: 48, margin: 0 }} onPress={() => {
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
        <IconButton icon="arrow-up" mode="contained" containerColor={theme.colors.primary} iconColor={theme.colors.onPrimary}
          accessibilityLabel={t('Send message', 'Gửi tin nhắn')} style={{ width: 48, height: 48, margin: 0 }}
          disabled={!message || busy || !composer || (!!selectedId && !selected) || !!selected?.turns.some(turn => turn.status === 'queued' || turn.status === 'streaming')}
          onPress={() => { followTranscript.current = true; Keyboard.dismiss(); void run(queue); }} />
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
        const conversation = await service.create();
        if (currentService.current === service && alive.current) {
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
          await service.organize(historyEdit.id, historyEdit.kind === 'title' ? { title: historyEdit.text } : { project: historyEdit.text });
          setHistoryEdit(null);
        })}>{t('Save', 'Lưu')}</Button>
        {historyEdit.kind === 'project' && <Button disabled={busy} onPress={() => void run(async () => {
          await service.organize(historyEdit.id, { project: null }); setHistoryEdit(null);
        })}>{t('Remove from project', 'Đưa ra khỏi dự án')}</Button>}
        <Button disabled={busy} onPress={() => setHistoryEdit(null)}>{t('Cancel', 'Hủy')}</Button>
      </View>}
      {!!prompt && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !composer || (!!selectedId && !selected) || draftSaved || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => { setHistoryOpen(false); void run(async () => {
        if (!prompt.trim() || prompt.length > 12_000) { setFieldError(true); return; }
        const generation = lifecycle.current;
        const conversation = selected ?? await service.create();
        if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
        if (!selected) {
          updateComposer(conversation.id, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
          updateComposer(null, { text: '' }); setSelection({ service, id: conversation.id });
        }
        await service.saveDraft(conversation.id, prompt, currentRag, selected?.revision);
        if (alive.current && lifecycle.current === generation && currentService.current === service) {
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
        if (alive.current && lifecycle.current === generation && currentService.current === service) {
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
              if (alive.current && lifecycle.current === generation && currentService.current === service) {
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

function proposalLabel(name: string, t: (...copy: readonly string[]) => string): string {
  if (name === 'propose_calendar_draft') return t('Review calendar draft', 'Xem bản nháp lịch');
  return t('Review suggestion', 'Xem đề xuất');
}

function proposalErrorLabel(cause: unknown, t: (...copy: readonly string[]) => string): string {
  const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  if (code === 'CALENDAR_DRAFT_INVALID') return t('The event is missing a title, date or time.', 'Đề xuất lịch thiếu tiêu đề, ngày hoặc giờ.');
  if (code === 'CALENDAR_SESSION_CHANGED') return t('Session changed. Open it again.', 'Phiên đã đổi, hãy mở lại.');
  return t('This suggestion is not supported.', 'Chưa hỗ trợ đề xuất này.');
}

function statusLabel(status: ChatTurn['status'], t: (...copy: readonly string[]) => string): string {
  const labels: Record<ChatTurn['status'], [string, string]> = {
    queued: ['Waiting to send', 'Đang chờ gửi'],
    streaming: ['Answering…', 'Đang trả lời…'],
    complete: ['Done', 'Hoàn tất'],
    interrupted: ['Partial reply', 'Câu trả lời bị gián đoạn'],
    cancelled: ['Cancelled', 'Đã hủy'],
    failed: ['Failed', 'Lỗi'],
  };
  return t(...labels[status]);
}
