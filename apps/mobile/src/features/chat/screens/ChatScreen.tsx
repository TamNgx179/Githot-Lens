import { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ActivityIndicator, Button, HelperText, Text, TextInput, useTheme } from 'react-native-paper';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import type { ChatService } from '../services/chat-service';
import { segmentAnswer } from '../services/citation-display';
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
  canAskDocument?: (selection: ChatRagSelection) => Promise<boolean>;
}

type Snapshot = { service: ChatService; conversations: ConversationSummary[]; selected: Conversation | null };
type Composer = { text: string; rag?: ChatRagSelection & { name?: string } };

/** Integration-ready screen. It does not create a transport, credential or database. */
export function ChatScreen({ service, requestConsent, ragSelection, onClearRagSelection, onOpenCitation, onReviewToolProposal, copyText, canAskDocument }: ChatScreenProps) {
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
      if (alive.current && currentService.current === service) setError(t('Could not read local history.', 'Không đọc được lịch sử local.'));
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
    catch {
      if (alive.current && lifecycle.current === generation && currentService.current === service) {
        setError(t('The operation did not complete. Saved partial replies are kept; review before sending again.', 'Thao tác chưa hoàn tất. Phản hồi đã lưu được giữ lại; kiểm tra trước khi gửi lại.'));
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
    if (currentRag && canAskDocument && !await canAskDocument(currentRag)) throw new Error('DOCUMENT_NOT_READY');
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
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) throw new Error('DOCUMENT_NOT_READY');
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    const consent = await requestConsent(selected.id, { ...turn });
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service || !consent) return;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) throw new Error('DOCUMENT_NOT_READY');
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    await service.send(selected.id, turn.id, consent);
  };

  const approve = async (turn: ChatTurn) => {
    if (!selected || !requestConsent) return;
    const generation = lifecycle.current;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) throw new Error('DOCUMENT_NOT_READY');
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service) return;
    const consent = await requestConsent(selected.id, { ...turn });
    if (!alive.current || lifecycle.current !== generation || currentService.current !== service || !consent) return;
    if (turn.rag && canAskDocument && !await canAskDocument(turn.rag)) throw new Error('DOCUMENT_NOT_READY');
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
      t('This removes its questions and replies from this device. It cannot be undone.', 'Thao tác xóa câu hỏi và phản hồi khỏi thiết bị này. Không thể hoàn tác.'), [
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
              setNotice(t('Conversation deleted from this device.', 'Đã xóa cuộc trò chuyện khỏi thiết bị này.'));
            }
          });
        } },
      ]);
  };

  return <KeyboardAvoidingView style={{ flex: 1, backgroundColor: theme.colors.background }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingLeft: insets.left + 16, paddingRight: insets.right + 16, paddingBottom: insets.bottom + 24, gap: 16, maxWidth: 720, width: '100%', alignSelf: 'center' }}>
      <Text variant="headlineMedium">{t('Chat', 'Trò chuyện')}</Text>
      <Text>{t('History stays on this device. Saving a question does not send it to AI.', 'Lịch sử ở trên thiết bị này. Lưu câu hỏi chưa gửi nội dung đến AI.')}</Text>
      {!requestConsent && <Text>{t('AI sending is waiting for integration. You can save questions locally.', 'Gửi AI đang chờ tích hợp. Bạn có thể lưu câu hỏi local.')}</Text>}
      {busy && <ActivityIndicator accessibilityLabel={t('Working', 'Đang xử lý')} />}
      {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
      {!!error && <View accessibilityLiveRegion="polite" style={{ gap: 8 }}>
        <Text style={{ color: theme.colors.error }}>{error}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void load()}>{t('Read history again', 'Đọc lại lịch sử')}</Button>
      </View>}
      <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(async () => {
        const conversation = await service.create();
        if (currentService.current === service && alive.current) {
          selectionGeneration.current += 1;
          setSelection({ service, id: conversation.id });
        }
      })}>{t('New conversation', 'Cuộc trò chuyện mới')}</Button>
      {conversations.length === 0 && <Text>{t('No saved conversations yet.', 'Chưa có cuộc trò chuyện đã lưu.')}</Text>}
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
      {selected?.turns.map((turn) => <View key={turn.id} style={{ backgroundColor: theme.colors.surface, padding: 16, borderRadius: 16, gap: 12 }}>
        <Text variant="labelLarge">{t('You', 'Bạn')}</Text>
        <Text selectable>{turn.prompt}</Text>
        {turn.rag && <Text variant="labelMedium">{t(`About document · version ${turn.rag.version}`, `Hỏi theo tài liệu · phiên bản ${turn.rag.version}`)}</Text>}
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
              if (alive.current && lifecycle.current === generation && currentService.current === service) setNotice(t('Reply copied.', 'Đã sao chép câu trả lời.'));
            } catch {
              if (alive.current && lifecycle.current === generation && currentService.current === service) setError(t('Could not copy the reply. Try again.', 'Không sao chép được câu trả lời. Hãy thử lại.'));
            }
          })}>{t('Copy reply', 'Sao chép câu trả lời')}</Button>}
        </>}
        {turn.sourceStatus === 'insufficient_sources' && <Text accessibilityLiveRegion="polite">
          {t('The selected document does not contain enough information to answer. Nothing was guessed.', 'Tài liệu đã chọn không đủ thông tin để trả lời. Lens không đoán thêm.')}
        </Text>}
        {turn.status === 'complete' && turn.sourceStatus === 'ok' && !turn.citations?.length && <Text>
          {t('No valid source was cited. Check the document before relying on this answer.', 'Không có nguồn hợp lệ được trích. Hãy kiểm tra tài liệu trước khi dùng câu trả lời.')}
        </Text>}
        {!!turn.citations?.length && <View style={{ gap: 8 }}>
          <Text variant="labelLarge">{t('Sources', 'Nguồn')}</Text>
          {turn.citations.map((source) => <Button key={source.chunkId} mode="outlined" contentStyle={{ minHeight: 48 }}
            disabled={!onOpenCitation || !turn.rag} onPress={() => onOpenCitation?.({ ...turn.rag! }, source)}>
            {t(`Open page ${source.page}`, `Mở trang ${source.page}`)}
          </Button>)}
        </View>}
        {!!turn.toolProposals?.length && <View style={{ gap: 8 }}>
          <Text variant="labelLarge">{t('Suggested actions · nothing has been changed', 'Đề xuất · chưa thay đổi gì')}</Text>
          {turn.toolProposals.map((proposal) => <Button key={proposal.callId} mode="contained-tonal" contentStyle={{ minHeight: 48 }}
            disabled={busy || !onReviewToolProposal} onPress={() => reviewProposal(proposal)}>
            {proposalLabel(proposal.name, t)}
          </Button>)}
        </View>}
        <Text accessibilityLiveRegion="polite">{statusLabel(turn.status, t)}</Text>
        {turn.status === 'queued' && <View style={{ gap: 8 }}>
          <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || !requestConsent} onPress={() => void run(() => send(turn))}>{t('Review and send', 'Xem lại và gửi')}</Button>
          {turn.approval
            ? <>
              <Text>{t('Approved · will send when the app is open and online', 'Đã đồng ý · sẽ gửi khi mở app và có mạng')}</Text>
              <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(() => service.revokeApproval(selected.id, turn.id))}>{t('Withdraw approval', 'Rút lại đồng ý')}</Button>
            </>
            : <Button contentStyle={{ minHeight: 48 }} disabled={busy || !requestConsent} onPress={() => void run(() => approve(turn))}>{t('Review and send when online', 'Xem lại và gửi khi có mạng')}</Button>}
          <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => void run(() => service.cancelQueued(selected.id, turn.id))}>{t('Cancel saved question', 'Hủy câu hỏi đã lưu')}</Button>
        </View>}
        {turn.status === 'streaming' && <Button contentStyle={{ minHeight: 48 }} onPress={() => service.cancel()}>{t('Stop response', 'Dừng phản hồi')}</Button>}
      </View>)}
      {currentRag && <View style={{ backgroundColor: theme.colors.secondaryContainer, padding: 12, borderRadius: 12, gap: 8 }}>
        <Text>{t(`Next question is about “${currentRag.name ?? currentRag.documentId}” (version ${currentRag.version}).`, `Câu hỏi tiếp theo hỏi theo “${currentRag.name ?? currentRag.documentId}” (phiên bản ${currentRag.version}).`)}</Text>
        <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
          updateComposer(selectedId, { text: prompt }); onClearRagSelection?.();
        }}>{t('Ask without the document', 'Hỏi không theo tài liệu')}</Button>
      </View>}
      <TextInput accessibilityLabel={t('Question', 'Câu hỏi')} mode="outlined" label={t('Question', 'Câu hỏi')} placeholder={t('Write a question to save on this device', 'Nhập câu hỏi để lưu trên thiết bị')} multiline value={prompt} error={fieldError} disabled={busy || !composer} onChangeText={(text) => { updateComposer(selectedId, { ...composer, text }); setFieldError(false); }} />
      <HelperText type={fieldError ? 'error' : 'info'} visible>{fieldError ? t('Enter 1–12,000 characters.', 'Nhập từ 1–12.000 ký tự.') : `${prompt.length}/12.000`}</HelperText>
      {!!prompt && <Text accessibilityLiveRegion="polite">{draftSaved
        ? t('Draft saved on this device. Reopen this conversation to restore it.', 'Bản nháp đã lưu trên thiết bị. Mở lại hội thoại này để khôi phục.')
        : t('Unsaved draft. Save it before closing the app.', 'Bản nháp chưa lưu. Hãy lưu trước khi đóng app.')}</Text>}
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
          setNotice(t('Draft saved locally · not sent.', 'Đã lưu bản nháp local · chưa gửi.'));
        }
      })}>{t('Save draft', 'Lưu bản nháp')}</Button>
      {savedDraft && !draftSaved && <Button contentStyle={{ minHeight: 48 }} disabled={busy} onPress={() => {
        updateComposer(selectedId, { text: savedDraft.text, ...(savedDraft.rag ? { rag: savedDraft.rag } : {}) });
        setFieldError(false);
      }}>{t('Restore saved draft', 'Khôi phục bản nháp đã lưu')}</Button>}
      {savedDraft && <Button contentStyle={{ minHeight: 48 }} disabled={busy || !!selected?.turns.some((turn) => turn.status === 'streaming')} onPress={() => void run(async () => {
        const generation = lifecycle.current;
        await service.discardDraft(selected.id, selected.revision);
        if (alive.current && lifecycle.current === generation && currentService.current === service) {
          updateComposer(selected.id, { text: '' }); setNotice(t('Saved draft removed.', 'Đã xóa bản nháp đã lưu.'));
        }
      })}>{t('Discard saved draft', 'Xóa bản nháp đã lưu')}</Button>}
      <Button mode="contained" contentStyle={{ minHeight: 48 }} disabled={busy || !composer || (!!selectedId && !selected) || !!selected?.turns.some((turn) => turn.status === 'queued' || turn.status === 'streaming')} onPress={() => void run(queue)}>{t('Save question locally', 'Lưu câu hỏi local')}</Button>
    </ScrollView>
  </KeyboardAvoidingView>;
}

function proposalLabel(name: string, t: (...copy: readonly string[]) => string): string {
  if (name === 'propose_calendar_draft') return t('Review calendar draft', 'Xem bản nháp lịch');
  return t('Review suggestion', 'Xem đề xuất');
}

function proposalErrorLabel(cause: unknown, t: (...copy: readonly string[]) => string): string {
  const code = cause && typeof cause === 'object' ? (cause as { code?: unknown }).code : undefined;
  if (code === 'CALENDAR_DRAFT_INVALID') return t('The suggested event is missing a valid title, date or time. Ask again with those details.', 'Đề xuất lịch thiếu tiêu đề, ngày hoặc giờ hợp lệ. Hãy hỏi lại kèm đủ thông tin.');
  if (code === 'CALENDAR_SESSION_CHANGED') return t('Your session changed. Open the suggestion again.', 'Phiên đăng nhập đã thay đổi. Hãy mở lại đề xuất.');
  return t('This suggestion cannot be reviewed in this version.', 'Phiên bản này chưa xem được đề xuất này.');
}

function statusLabel(status: ChatTurn['status'], t: (...copy: readonly string[]) => string): string {
  const labels: Record<ChatTurn['status'], [string, string]> = {
    queued: ['Saved locally · not sent', 'Đã lưu local · chưa gửi'],
    streaming: ['Receiving response', 'Đang nhận phản hồi'],
    complete: ['Response complete', 'Phản hồi hoàn tất'],
    interrupted: ['Interrupted · partial response', 'Gián đoạn · phản hồi một phần'],
    cancelled: ['Cancelled', 'Đã hủy'],
    failed: ['Failed · review before retrying', 'Lỗi · kiểm tra trước khi thử lại'],
  };
  return t(...labels[status]);
}
