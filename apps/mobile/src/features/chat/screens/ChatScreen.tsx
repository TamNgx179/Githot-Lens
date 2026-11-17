import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { surfaceDepth } from '../../../shared/components/surface-depth';
import type { ReactNode } from 'react';
import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HelperText, ProgressBar, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ChatService } from '../services/chat-service';
import { segmentAnswer } from '../services/citation-display';
import { chatErrorLabel } from '../services/chat-error-copy';
import type { ChatConsent, ChatRagSelection, ChatSourceRef, ChatToolProposal, ChatTurn, Conversation, ConversationSummary } from '../types/chat.types';

export interface ChatScreenProps {
  service: ChatService;
  /** Root presents disclosure/provider eligibility; null means declined. */
  requestConsent?: (conversationId: string, turn: ChatTurn) => Promise<ChatConsent | null>;
  /**
   * Document version the next question is about, chosen in Documents and confirmed indexed
   * (RagIndexService.canAsk). Null/undefined means ordinary chat.
   */
  ragSelection?: (ChatRagSelection & { name: string }) | null;
  /** Clears the selection; switching to ordinary chat is always the user's explicit choice (BR-26). */
  onClearRagSelection?: () => void;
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
type Composer = { text: string; rag?: ChatRagSelection & { name?: string } };

/** Integration-ready screen. It does not create a transport, credential or database. */
export function ChatScreen({ service, requestConsent, ragSelection, onClearRagSelection, onOpenCitation, onReviewToolProposal, copyText, canAskDocument, onReportAnswer, renderAttachmentSetup }: ChatScreenProps) {
  const theme = useTheme();
  const { t } = usePreferences();
  const insets = useSafeAreaInsets();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [selection, setSelection] = useState<{ service: ChatService; id: string } | null>(null);
  const [drafts, setDrafts] = useState<{ service: ChatService; values: Map<string | null, Composer> }>(() => ({ service, values: new Map([[null, { text: '' }]]) }));
  const [busy, setBusy] = useState(false);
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
    if (ragSelection) updateComposer(selectedId, { text: prompt, rag: { ...ragSelection } });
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
    if (!prompt.trim() || prompt.length > 12_000) { setFieldError(true); return; }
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
    await service.queue(conversation.id, prompt, currentRag ? { documentId: currentRag.documentId, version: currentRag.version } : undefined, selected?.revision);
    if (alive.current && lifecycle.current === generation && currentService.current === service) {
      setSelection({ service, id: conversation.id });
      updateComposer(conversation.id, { text: '', ...(currentRag ? { rag: currentRag } : {}) });
      if (!selected) updateComposer(null, { text: '' });
    }
  };

  const send = async (turn: ChatTurn) => {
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
    await service.send(selected.id, turn.id, consent);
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

  const confirmDelete = () => {
    if (!selected || busy) return;
    const id = selected.id;
    const generation = lifecycle.current;
    const selectionVersion = selectionGeneration.current;
    Alert.alert(t('Delete conversation?', 'Xóa cuộc trò chuyện?'),
      t('Removes it from this device. Cannot be undone.', 'Xóa khỏi máy này, không hoàn tác được.'), [
        { text: t('Cancel', 'Hủy'), style: 'cancel' },
        { text: t('Delete', 'Xóa'), style: 'destructive', onPress: () => {
          if (!alive.current || lifecycle.current !== generation || currentService.current !== service ||
            selectionGeneration.current !== selectionVersion || selectedIdRef.current !== id) return;
          void run(async () => {
            await service.delete(id);
            if (alive.current && lifecycle.current === generation && currentService.current === service) {
              selectionGeneration.current += 1;
              updateComposer(null, { text: prompt, ...(currentRag ? { rag: currentRag } : {}) });
              setDrafts((previous) => {
                if (previous.service !== service) return previous;
                const values = new Map(previous.values); values.delete(id);
                return { service, values };
              });
              setSelection(null);
              setNotice(t('Conversation deleted.', 'Đã xóa cuộc trò chuyện.'));
            }
          });
        } },
      ]);
  };

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScreenHeader title={t('Chat', 'Trò chuyện')} />
    {busy && <ProgressBar indeterminate accessibilityRole="progressbar" accessibilityLabel={t('Working', 'Đang xử lý')} />}
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, paddingBottom: insets.bottom + 24, gap: 16, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <Text>{t('Saved on this device. Sent to AI only after you confirm.', 'Lưu trên máy, chỉ gửi AI khi bạn xác nhận.')}</Text>
      {!requestConsent && <Text>{t('AI is not connected yet.', 'Chưa kết nối AI.')}</Text>}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void load()}>{t('Reload', 'Tải lại')}</Button>
      </View>}
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
        const conversation = await service.create();
        if (currentService.current === service && alive.current) {
          selectionGeneration.current += 1;
          setSelection({ service, id: conversation.id });
        }
      })}>{t('New conversation', 'Cuộc trò chuyện mới')}</Button>
      {conversations.length === 0 && <Text>{t('No chats yet.', 'Chưa có cuộc trò chuyện.')}</Text>}
      <View style={{ gap: 8 }}>
        {conversations.map((conversation) => <Button key={conversation.id} mode={conversation.id === selectedId ? 'contained-tonal' : 'outlined'} contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
          selectionGeneration.current += 1;
          setSelection({ service, id: conversation.id });
        }}>
          {conversation.title || t('New conversation', 'Cuộc trò chuyện mới')}
        </Button>)}
      </View>
      {selected && <Button contentStyle={{ minHeight: 48 }} textColor={theme.colors.error} disabled={busy} onPress={confirmDelete}>
        {t('Delete conversation', 'Xóa cuộc trò chuyện')}
      </Button>}
      {selected?.turns.map((turn) => <View key={turn.id} style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, padding: 16, borderRadius: 16, gap: 12 }}>
        <Text variant="labelLarge">{t('You', 'Bạn')}</Text>
        <Text selectable>{turn.prompt}</Text>
        {turn.rag && <Text variant="labelMedium">{t(`Document · v${turn.rag.version}`, `Tài liệu · bản ${turn.rag.version}`)}</Text>}
        {!!turn.answer && <>
          <Text variant="labelLarge">{t('Assistant', 'Trợ lý')}</Text>
          {/* Plain Text deliberately does not execute HTML/Markdown or load remote images. */}
          <Text selectable>
            {segmentAnswer(turn.answer, turn.citations, (page) => t(`p. ${page}`, `tr. ${page}`)).map((segment, index) => segment.kind === 'text'
              ? segment.text
              : <Text key={index} accessibilityRole="link" style={{ color: theme.colors.primary, textDecorationLine: 'underline' }}
                onPress={onOpenCitation && turn.rag ? () => onOpenCitation({ ...turn.rag! }, segment.source) : undefined}>
                {` [${segment.label}]`}
              </Text>)}
          </Text>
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
          <Text variant="labelLarge">{t('Suggestions · not applied', 'Đề xuất · chưa áp dụng')}</Text>
          {turn.toolProposals.map((proposal) => <Button key={proposal.callId} mode="contained-tonal" contentStyle={{ minHeight: 48 }}
            disabled={busy || !onReviewToolProposal} onPress={() => reviewProposal(proposal)}>
            {proposalLabel(proposal.name, t)}
          </Button>)}
        </View>}
        <Text accessibilityLiveRegion="polite">{statusLabel(turn.status, t)}</Text>
        {(turn.status === 'failed' || turn.status === 'interrupted') && !!chatErrorLabel(turn.errorCode, t) &&
          <Text style={{ color: theme.colors.onSurfaceVariant }}>{chatErrorLabel(turn.errorCode, t)}</Text>}
        {(turn.status === 'failed' || turn.status === 'interrupted' || turn.status === 'cancelled') && <Button mode="outlined" contentStyle={{ minHeight: 48 }}
          disabled={busy || !composer} accessibilityHint={t('Copies this question into the question box. Nothing is sent until you send it.', 'Chép câu hỏi này vào ô nhập. Chưa gửi cho đến khi bạn bấm gửi.')}
          onPress={() => {
            // BR-08: never resend automatically; the user reviews, consents and sends as a new turn.
            setNotice(''); setError('');
            if (prompt.trim() && prompt !== turn.prompt) {
              setError(t('Send or clear the question you are writing first.', 'Hãy gửi hoặc xóa câu hỏi đang soạn trước.'));
              return;
            }
            updateComposer(selectedId, { text: turn.prompt, ...(turn.rag ? { rag: { ...turn.rag } } : {}) });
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
      {currentRag && <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.secondaryContainer, padding: 12, borderRadius: 12, gap: 8 }}>
        <Text>{t(`Asking about “${currentRag.name ?? currentRag.documentId}” (v${currentRag.version}).`, `Đang hỏi theo “${currentRag.name ?? currentRag.documentId}” (bản ${currentRag.version}).`)}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
          updateComposer(selectedId, { text: prompt }); onClearRagSelection?.();
        }}>{t('Ask without document', 'Bỏ tài liệu')}</Button>
      </View>}
      {currentRag && renderAttachmentSetup?.(currentRag)}
      <TextInput accessibilityLabel={t('Question', 'Câu hỏi')} mode="outlined" label={t('Question', 'Câu hỏi')} placeholder={t('Type a question', 'Nhập câu hỏi')} multiline value={prompt} error={fieldError} disabled={busy || !composer} onChangeText={(text) => { updateComposer(selectedId, { ...composer, text }); setFieldError(false); }} />
      <HelperText type={fieldError ? 'error' : 'info'} visible>{fieldError ? t('Enter 1–12,000 characters.', 'Nhập từ 1–12.000 ký tự.') : t(`${prompt.length}/12,000`, `${prompt.length}/12.000`)}</HelperText>
      {!!prompt && <Text accessibilityLiveRegion="polite">{draftSaved
        ? t('Draft saved.', 'Đã lưu nháp.')
        : t('Draft not saved.', 'Nháp chưa lưu.')}</Text>}
      <Button contentStyle={{ minHeight: 48 }} disabled={busy || !composer || (!!selectedId && !selected) || draftSaved || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => void run(async () => {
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
          setNotice(t('Draft saved · not sent.', 'Đã lưu nháp · chưa gửi.'));
        }
      })}>{t('Save draft', 'Lưu nháp')}</Button>
      {savedDraft && !draftSaved && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
        updateComposer(selectedId, { text: savedDraft.text, ...(savedDraft.rag ? { rag: savedDraft.rag } : {}) });
        setFieldError(false);
      }}>{t('Restore draft', 'Khôi phục nháp')}</Button>}
      {savedDraft && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => void run(async () => {
        const generation = lifecycle.current;
        await service.discardDraft(selected.id, selected.revision);
        if (alive.current && lifecycle.current === generation && currentService.current === service) {
          updateComposer(selected.id, { text: '' }); setNotice(t('Draft deleted.', 'Đã xóa nháp.'));
        }
      })}>{t('Delete draft', 'Xóa nháp')}</Button>}
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || !composer || (!!selectedId && !selected) || !!selected?.turns.some((turn) => turn.status === 'queued' || turn.status === 'streaming')} onPress={() => void run(queue)}>{t('Save question', 'Lưu câu hỏi')}</Button>
    </ScrollView>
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
    queued: ['Saved · not sent', 'Đã lưu · chưa gửi'],
    streaming: ['Answering…', 'Đang trả lời…'],
    complete: ['Done', 'Hoàn tất'],
    interrupted: ['Interrupted · partial', 'Bị ngắt · trả lời dở'],
    cancelled: ['Cancelled', 'Đã hủy'],
    failed: ['Failed', 'Lỗi'],
  };
  return t(...labels[status]);
}
