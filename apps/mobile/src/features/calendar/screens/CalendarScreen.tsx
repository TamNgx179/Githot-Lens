import { ClayEmptyState } from '../../../shared/components/ClayEmptyState';
import { CalendarExportButton } from '../components/CalendarExportButton';
import { ClayIllustration } from '../../../shared/components/ClayIllustration';
import { glossyPrimary, surfaceDepth } from '../../../shared/components/surface-depth';
import { ScreenHeader } from '../../../shared/components/ScreenHeader';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, Keyboard, Pressable, ScrollView, View, useWindowDimensions, type TextInput as NativeTextInput } from 'react-native';
import { Checkbox, ActivityIndicator, Switch, Text, useTheme } from 'react-native-paper';
import { Button, TextInput } from '../../../shared/components/DepthControls';
import { randomUUID } from 'expo-crypto';
import { AppIcon } from '../../../shared/components/AppIcon';
import { CalendarAgendaControls } from '../components/CalendarAgendaControls';
import { RepeatEnd, RepeatReviewNotice, RepeatSummary, SourceMismatchNotice, TitleMarksNotice } from '../components/DraftReviewNotices';
import { LocationField } from '../components/LocationField';
import { changedLocation, withRepeatEnd, type DraftReviewNotes } from '../model/draft-review';
import { CalendarOverlapNotice } from '../components/CalendarOverlapNotice';
import { AlsoUpdate, SaveProblems } from '../components/SaveProblems';
import { editComplete, type EditBatch } from '../model/linked-edit';
import { CalendarRecoveryNotice } from '../components/CalendarRecoveryNotice';
import { batchRecovery } from '../model/calendar-recovery';
import { queryAgenda, searchTitle } from '../model/agenda-query';
import { draftOverlaps } from '../model/event-overlap';
import { CalendarDialog } from '../components/CalendarDialog';
import { CalendarDiscardConfirmation, CalendarFormDestination, CalendarFormSection } from '../components/CalendarFormContext';
import { formDraftChanged, formDraftState } from '../model/form-draft-state';
import { DeviceCalendarSelection } from '../components/DeviceCalendarSelection';
import { CreateDestinations, type CreateTargets } from '../components/CreateDestinations';
import { batchComplete } from '../model/device-create-batch';
import { defaultSourceColor } from '../model/source-colors';
import type { CalendarColor } from '../model/calendar-options';
import { RecurringScopePicker } from '../components/RecurringScopePicker';
import { accountKey, calendarLabel } from '../model/device-selection';
import { eventCardAppearance } from '../model/event-appearance';
import { DatePicker, TimePicker } from '../components/CalendarPickers';
import { GoogleCalendarIcon } from '../components/GoogleCalendarIcon';
import { ColorPicker, RepeatDropdown, repeatLabel } from '../components/EventOptions';
import { nextCalendarDate, normalizeRepeat } from '../model/calendar-options';
import { usePreferences } from '../../../shared/preferences/PreferencesProvider';
import { useFeedback } from '../../../shared/feedback/FeedbackProvider';
import { calendarColorAffordance } from '../../../shared/preferences/palette';
import { useCalendar } from '../hooks/useCalendar';
import { useDeviceCalendar } from '../hooks/useDeviceCalendar';
import { useCalendarSource } from '../hooks/useCalendarSource';
import { deviceCalendar, type DeviceCalendar } from '../services/device-calendar';
import { calendarRange, dateKey, navigateWeek, parseDate, validateDraft, weekColumns, weekDates, type CalendarDraft, type DraftErrors } from '../model/calendar-model';
import type { CalendarDelete, CalendarItem } from '../services/calendar-api';
import { parseCalendarDraftRequest, type CalendarEditorRequest } from '../contracts';
import { appTimezone, wallInstant, zonedParts } from '../../../shared/preferences/timezone';
import { projectDraftZone } from '../model/draft-timezone';

export function CalendarScreen({ externalReview, onReviewConsumed, editorOnly = false, onEditorClose, onCreated, focusDate, focusVisit, accessory, onReviewSave }: {
  externalReview?: CalendarEditorRequest | null; onReviewConsumed?: () => void;
  editorOnly?: boolean; onEditorClose?: () => void; onCreated?: (date: string) => void; focusDate?: string; focusVisit?: string;
  /** Extra entry shown with the calendar sources. `editing` is true while something that must not be replaced is open. */
  accessory?: (editing: boolean) => ReactNode;
  /** Outcome of creating the event for a review request. An uncertain save reports only 'started'. */
  onReviewSave?: (requestId: string, state: 'started' | 'saved' | 'failed') => void | Promise<void>;
} = {}) {
  const feedback = useFeedback();
  const theme = useTheme(), { t, language, effectiveTimezone } = usePreferences(), { width, fontScale } = useWindowDimensions();
  const today = effectiveTimezone ? zonedParts(Date.now(), effectiveTimezone).date : dateKey(new Date());
  const initialDocument = editorOnly && externalReview && 'source' in externalReview ? externalReview : null;
  const [selected, setSelected] = useState(initialDocument?.draft.date || today);
  useEffect(() => { if (focusDate && parseDate(focusDate)) setSelected(focusDate); }, [focusDate, focusVisit]);
  const { source, setSource, sourceError, sourceReady } = useCalendarSource();
  const calendar = useCalendar(selected, sourceReady && source === 'google'), device = useDeviceCalendar(selected, sourceReady && source === 'device');
  const primary = theme.colors.primary, muted = theme.colors.onSurfaceVariant;
  const [pane, setPane] = useState<'form' | 'batch' | 'batchDiscard' | 'edits' | 'date' | 'endDate' | 'until' | 'color' | 'scope' | 'jump' | 'start' | 'end' | 'detail' | 'delete' | 'sources' | 'googleAccount' | 'add' | 'manage' | 'device' | 'switch' | 'disconnect' | null>(null);
  const googleWorking = useRef(false), screenAlive = useRef(true);
  const flowScope = `${device.ownerKey || ''}:${calendar.ownerKey || ''}:${source}`;
  const noticeOwner = `${device.ownerKey || ''}:${calendar.ownerKey || ''}`, noticeOwnerRef = useRef(noticeOwner); noticeOwnerRef.current = noticeOwner;
  const flowEpoch = useRef({ key: flowScope, value: 0 });
  if (flowEpoch.current.key !== flowScope) flowEpoch.current = { key: flowScope, value: flowEpoch.current.value + 1 };
  useEffect(() => { screenAlive.current = true; return () => { screenAlive.current = false; }; }, []);
  const [googleFlowError, setGoogleFlowError] = useState(false);
  const [googleAction, setGoogleAction] = useState<'entry' | 'continue' | 'other' | null>(null);
  const [mutationScope, setMutationScope] = useState<'instance' | 'series' | undefined>(), [scopeAction, setScopeAction] = useState<'edit' | 'delete'>('edit');
  const [scopeLoading, setScopeLoading] = useState(false), [scopeError, setScopeError] = useState(false);
  const [repeatExpanded, setRepeatExpanded] = useState(false);
  const [disconnectSource, setDisconnectSource] = useState<'google' | 'device'>('google');
  const [selection, setSelection] = useState<{ source: 'device'; calendar: DeviceCalendar } | { source: 'google'; id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [save, setSave] = useState<{ id: string; source: 'google' | 'device'; phase: 'saving' | 'recover'; kind?: 'create' | 'edit' | 'delete'; error?: string } | null>(null);
  const deleteInput = useRef<CalendarDelete | null>(null);
  const saving = save?.phase === 'saving';
  const saveRef = useRef(save); saveRef.current = save;
  const [detail, setDetail] = useState<CalendarItem | null>(null), [editing, setEditing] = useState<CalendarItem | null>(null);
  const [draftCalendar, setDraftCalendar] = useState<DeviceCalendar | null>(null);
  const [createTargets, setCreateTargets] = useState<CreateTargets>({});
  const [createOptions, setCreateOptions] = useState<DeviceCalendar[]>([]), [catalogLoading, setCatalogLoading] = useState(false), [catalogError, setCatalogError] = useState(false);
  const [catalogFor, setCatalogFor] = useState('');
  const [batchWriting, setBatchWriting] = useState(false), batchWritingRef = useRef(false);
  const [batchPalette, setBatchPalette] = useState<CalendarColor[]>([]), [batchPaletteLoading, setBatchPaletteLoading] = useState(false), [batchPaletteError, setBatchPaletteError] = useState(false);
  const targets = Object.values(createTargets).filter((item): item is DeviceCalendar => Boolean(item));
  const canChooseEventColor = editing?.colorEditable !== false && (Boolean(editing) || source !== 'device' || targets.length > 0);
  const targetsKey = JSON.stringify(targets.map(item => [item.id, item.identity]));
  const bindings = device.bindings || (device.binding ? [device.binding] : []);
  const originCalendar = (event?: CalendarItem | null) => event?.deviceCalendar || (bindings.length === 1 ? bindings[0] : null);
  const formCalendar = editing ? originCalendar(editing) : draftCalendar;
  const [draft, setDraft] = useState<CalendarDraft>(initialDocument?.draft ?? { title: '', date: today, start: '09:00', end: '10:00' });
  const [notes, setNotes] = useState<DraftReviewNotes | null>(initialDocument?.review ?? null);
  /** The title as it was proposed; suggestions stop once the person edits it. */
  const [proposedTitle, setProposedTitle] = useState<string | null>(initialDocument?.draft.title ?? null);
  const initialForm = useRef<ReturnType<typeof formDraftState> | null>(null);
  const prefilledForm = useRef(false), editorIdentity = useRef<string | null>(null);
  const [discardConfirmation, setDiscardConfirmation] = useState(false);
  const [errors, setErrors] = useState<DraftErrors>({}), [requestId, setRequestId] = useState(initialDocument?.requestId ?? '');
  const explicitColor = useRef(false);
  const titleRef = useRef<NativeTextInput>(null), locationRef = useRef<NativeTextInput>(null), columns = weekColumns(Math.min(width, 720) - 24, fontScale);
  const locale = language === 'vi' ? 'vi-VN' : 'en-GB';
  const formatted = (date: string, options: Intl.DateTimeFormatOptions) => parseDate(date)?.toLocaleDateString(locale, options) || date;
  const activeName = source === 'device' ? device.binding?.name : calendar.status?.calendarName;
  const activeZone = effectiveTimezone;
  const scheduleZone = editing && mutationScope === 'series' && !draft.allDay ? editing.eventTimezone || activeZone : activeZone;
  let ruleDraft = draft;
  try { if (activeZone && scheduleZone) ruleDraft = projectDraftZone(draft, activeZone, scheduleZone); } catch { /* Inline validation owns incomplete inputs. */ }
  const reviewZone = useRef(activeZone);
  useEffect(() => {
    if (reviewZone.current === activeZone) return;
    reviewZone.current = activeZone;
    if (!saveRef.current && !batchWritingRef.current) { if (editorOnly) onEditorClose?.(); setPane(null); setDetail(null); setEditing(null); setSelected(today); }
  }, [activeZone]);
  const updatedAt = source === 'device' ? device.updatedAt : calendar.status?.lastSyncedAt;
  const busy = source === 'device' ? device.busy : calendar.busy;
  const activeError = source === 'device' ? device.error : calendar.actionError;
  const syncCode = source === 'google' ? calendar.readError || calendar.status?.error ||
    (calendar.status?.status === 'reconnect_required' ? 'RECONNECT_REQUIRED' : calendar.status?.status === 'permission_required' ? 'PERMISSION_REQUIRED' : calendar.status?.status === 'quota_paused' ? 'QUOTA_PAUSED' : null) : null;
  const needsPermission = Boolean(syncCode && /PERMISSION|RECONNECT|OFFLINE_GRANT/.test(syncCode));
  const quotaPaused = Boolean(syncCode && /QUOTA|RATE_LIMIT|PAUSED/.test(syncCode));
  const [now, setNow] = useState(Date.now);
  const retryAt = calendar.status?.retryAt ? Date.parse(calendar.status.retryAt) : 0;
  useEffect(() => {
    if (source !== 'google' || !Number.isFinite(retryAt) || retryAt <= Date.now()) return;
    setNow(Date.now());
    const timer = setInterval(() => { const time = Date.now(); setNow(time); if (time >= retryAt) clearInterval(timer); }, 1000);
    return () => clearInterval(timer);
  }, [source, syncCode, retryAt]);
  const coolingDown = Number.isFinite(retryAt) && retryAt > now;
  const refreshLocked = source === 'google' && (calendar.refreshBlocked ?? (coolingDown || quotaPaused && !retryAt));
  const syncing = source === 'device' ? device.refreshing : calendar.refreshing;
  const creating = !editing;
  const formActive = Boolean(pane && ['form', 'color', 'date', 'endDate', 'until', 'start', 'end'].includes(pane));
  const currentEditorIdentity = JSON.stringify([noticeOwner, source, source === 'google' ? [calendar.status?.calendarId, calendar.status?.generation] : device.ownerKey]);
  useEffect(() => {
    if (!editorIdentity.current || editorIdentity.current === currentEditorIdentity || saveRef.current || batchWritingRef.current) return;
    initialForm.current = null; prefilledForm.current = false; editorIdentity.current = null;
    setDiscardConfirmation(false); setPane(null); setEditing(null); setNotes(null);
    if (editorOnly) onEditorClose?.();
  }, [currentEditorIdentity]);
  const catalogScope = `${requestId}:${device.ownerKey || ''}`;
  const catalogReady = catalogFor === catalogScope;
  const connected = source === 'device' ? Boolean(device.linked ?? bindings.length) : calendar.status?.status === 'connected' && Boolean(calendar.status.calendarId);
  const reviewSourceUsable = connected && (source !== 'device' || !device.error && bindings.some(item => item.writable));
  const consumedReview = useRef<CalendarEditorRequest | null>(null);
  const setupReview = useRef<CalendarEditorRequest | null>(null);
  const pausedReview = useRef<CalendarEditorRequest | null>(null);
  const reviewOwner = useRef<string | null>(device.ownerKey || calendar.ownerKey ? noticeOwner : null);
  const switchingReview = useRef<CalendarEditorRequest | null>(null);
  useEffect(() => { if (!editorOnly) setPane(null); setDiscardConfirmation(false); initialForm.current = null; prefilledForm.current = false; editorIdentity.current = null; setCreateTargets({}); setCreateOptions([]); setCatalogFor(''); saveRef.current = null; setSave(null); deleteInput.current = null; }, [device.ownerKey, calendar.ownerKey]);
  useEffect(() => {
    if (!externalReview || externalReview === consumedReview.current || save || batchWriting) return;
    if (reviewOwner.current !== null && reviewOwner.current !== noticeOwner) {
      reviewOwner.current = noticeOwner;
      if (setupReview.current === externalReview) {
        consumedReview.current = externalReview;
        setupReview.current = null; pausedReview.current = null; onReviewConsumed?.();
        return;
      }
    }
    if (device.ownerKey || calendar.ownerKey) reviewOwner.current = noticeOwner;
    if (setupReview.current !== externalReview) { setupReview.current = externalReview; pausedReview.current = null; }
    if (pausedReview.current === externalReview) return;
    if ('destination' in externalReview && externalReview.destination) {
      if (!sourceReady) return;
      if (source !== externalReview.destination) {
        if (switchingReview.current === externalReview) return;
        switchingReview.current = externalReview;
        void setSource(externalReview.destination);
        return;
      }
    }
    // A restored source preference alone is not a usable calendar connection.
    if (!sourceReady || (source === 'device' ? !device.restored : !calendar.status)) return;
    if (!reviewSourceUsable) { if (!pane) setPane('add'); return; }
    // Apply after owner-reset effects, including first mount. Prefill only; save remains explicit.
    const request = 'source' in externalReview ? externalReview : parseCalendarDraftRequest({ version: externalReview.version, requestId: externalReview.requestId, draft: externalReview.draft, ...(externalReview.review ? { review: externalReview.review } : {}) });
    consumedReview.current = externalReview;
    initialForm.current = formDraftState(request.draft, {}); prefilledForm.current = true; editorIdentity.current = currentEditorIdentity; setDiscardConfirmation(false);
    setEditing(null); setMutationScope(undefined); setRepeatExpanded(false); setDraftCalendar(null); setCreateTargets({}); setErrors({}); setRequestId(request.requestId);
    setSelected(request.draft.date || today); setDraft({ ...request.draft }); setNotes(request.review ?? null); setProposedTitle(request.draft.title); explicitColor.current = false; setPane('form');
    onReviewConsumed?.();
  }, [externalReview, save, batchWriting, onReviewConsumed, sourceReady, source, setSource, device.restored, reviewSourceUsable, noticeOwner, pane]);
  useEffect(() => {
    if (!formActive || !creating || source !== 'device') return;
    let active = true; setCatalogFor(''); setCatalogLoading(true); setCatalogError(false); setCreateOptions([]);
    void device.showCalendars().then(items => {
      if (!active) return;
      if (!Array.isArray(items)) { setCatalogError(true); return; }
      setCreateOptions(items);
      // Legacy saved bindings may lack account metadata. Re-key only the same concrete
      // calendar identity, never substitute another calendar from the account.
      setCreateTargets(previous => Object.fromEntries(Object.entries(previous).map(([key, item]) => {
        const fresh = item && items.find(option => option.id === item.id && option.identity === item.identity);
        return fresh ? [accountKey(fresh), fresh] : [key, item];
      })));
      setCatalogFor(catalogScope);
    }).catch(() => { if (active) setCatalogError(true); }).finally(() => { if (active) setCatalogLoading(false); });
    return () => { active = false; };
  }, [formActive, creating, source, catalogScope]);
  const paletteScope = JSON.stringify([source, requestId, targetsKey, creating && source === 'device' ? createOptions.map(item => [item.id, item.identity, item.writable]) : null, calendar.status?.calendarId, calendar.status?.generation]);
  const [readyPalette, setReadyPalette] = useState('');
  const colors = (creating && formActive ? readyPalette === paletteScope ? batchPalette : [] : source === 'device' ? device.colors : calendar.colors) || [];
  const paletteLoading = creating && formActive ? batchPaletteLoading || readyPalette !== paletteScope : source === 'device' ? device.colorsLoading : calendar.colorsLoading;
  const paletteError = creating && formActive ? batchPaletteError : source === 'device' ? device.colorError : calendar.colorError;
  const paletteTurn = useRef(0);
  const loadColors = async () => {
    if (!creating || !formActive) return source === 'device' ? device.loadColors?.(formActive ? formCalendar : undefined) : calendar.loadColors?.();
    const turn = ++paletteTurn.current; setBatchPaletteLoading(true); setBatchPaletteError(false); setBatchPalette([]); setReadyPalette('');
    try {
      const value = source === 'device' ? await device.createColors(targets) : await calendar.loadColors?.();
      if (!Array.isArray(value)) throw new Error('CALENDAR_COLOR_UNAVAILABLE');
      if (turn === paletteTurn.current) { setBatchPalette(value); setReadyPalette(paletteScope); }
    }
    catch { if (turn === paletteTurn.current) { setBatchPaletteError(true); setReadyPalette(paletteScope); } }
    finally { if (turn === paletteTurn.current) setBatchPaletteLoading(false); }
  };
  useEffect(() => { if (formActive && (source !== 'device' || !creating || catalogReady)) void loadColors(); return () => { ++paletteTurn.current; }; }, [formActive, creating, paletteScope, catalogReady, formCalendar?.id, formCalendar?.identity]);
  useEffect(() => {
    if (!creating || !formActive || paletteLoading || paletteError || readyPalette !== paletteScope || save) return;
    if (explicitColor.current && colors.some(color => color.key === draft.colorKey)) return;
    explicitColor.current = false;
    const key = defaultSourceColor(colors)?.key || null;
    if (initialForm.current) initialForm.current = { ...initialForm.current, color: key };
    setDraft(previous => previous.colorKey === key ? previous : { ...previous, colorKey: key });
  }, [creating, formActive, paletteLoading, paletteError, readyPalette, paletteScope, colors, save]);
  // Older servers reject unknown fields; the form explains this instead of losing the location silently.
  const canSaveLocation = source === 'device' || calendar.status?.supportsLocation === true;
  // Color never blocks saving. Only wait while the palette is still loading; without one the calendar's own color applies.
  const createColorReady = !creating || !paletteLoading;
  const createColorKey = !paletteError && colors.some(color => color.key === draft.colorKey) ? draft.colorKey : null;
  const days = weekDates(selected), viewedRange = calendarRange(selected);
  const discoveryScope = JSON.stringify([noticeOwner, source, activeZone, source === 'google' ? [calendar.status?.calendarId, calendar.status?.generation] : [device.viewMode, bindings.map(item => [item.id, item.identity]).sort()]]);
  const [discoveryView, setDiscoveryView] = useState({ scope: discoveryScope, query: '' });
  const query = discoveryView.scope === discoveryScope ? discoveryView.query : '';
  const [visibleCount, setVisibleCount] = useState(20);
  useEffect(() => { setDiscoveryView(previous => previous.scope === discoveryScope ? previous : { scope: discoveryScope, query: '' }); }, [discoveryScope]);
  useEffect(() => { setVisibleCount(20); }, [query, discoveryScope, selected]);
  const sourceEvents = source === 'device' ? device.discoveryEvents ?? device.events : calendar.discoveryEvents ?? calendar.events;
  const discoveryReady = source === 'device' ? device.discoveryReady ?? !!updatedAt : calendar.discoveryReady ?? !!updatedAt;
  const agenda = useMemo(() => queryAgenda(sourceEvents, selected, query), [sourceEvents, selected, query]);
  const searching = !!searchTitle(query);
  const hasDraftTitle = !!draft.title.trim();
  const overlap = useMemo(() => formActive && activeZone && hasDraftTitle ? draftOverlaps({ ...draft, title: 'draft' }, sourceEvents, activeZone, editing) : { invalid: true, items: [] },
    [formActive, activeZone, hasDraftTitle, draft.date, draft.endDate, draft.start, draft.end, draft.allDay, sourceEvents, editing]);
  const sourceWindow = source === 'google' ? calendar.status?.syncJob?.window : viewedRange;
  const overlapLimited = !discoveryReady || syncing || quotaPaused || !!activeError || !!syncCode || !!device.readErrors?.length && source === 'device'
    || !sourceWindow || sourceWindow.startDate > draft.date || sourceWindow.endDate <= (draft.endDate || draft.date)
    || draft.date < viewedRange.startDate || (draft.endDate || draft.date) >= viewedRange.endDate
    || source === 'device' && (editing ? !sourceEvents.some(event => event.deviceCalendar?.id === formCalendar?.id && event.deviceCalendar?.identity === formCalendar?.identity)
      : targets.some(item => !bindings.some(binding => binding.id === item.id && binding.identity === item.identity)));

  useEffect(() => { if (connected) void loadColors(); }, [connected, source, device.binding?.id, calendar.status?.calendarId, calendar.status?.generation]);
  const awaitingSource = !sourceReady || (source === 'device' ? !device.restored : !calendar.status);
  const waitingDiscovery = connected && (source === 'device' ? device.discoveryReady === false : calendar.discoveryReady === false);
  const loadingCalendar = awaitingSource || waitingDiscovery ? !syncCode && !activeError : source === 'device' && connected && !updatedAt && !activeError;
  const linked = source === 'device' ? Boolean(device.linked ?? bindings.length) : Boolean(calendar.status && calendar.status.status !== 'disconnected');
  const googleLabel = calendar.status?.accountEmail || (calendar.status?.calendarId?.includes('@') && !calendar.status.calendarId.endsWith('@group.calendar.google.com') ? calendar.status.calendarId : 'Google Calendar');
  const sourceLabel = source === 'device' ? t('Device calendar', 'Lịch trên máy') : googleLabel;
  const deviceAccounts = new Map<string, string>();
  bindings.forEach(item => {
    const label = item.localOnly ? t('Only on this device', 'Chỉ trên máy') : item.accountName?.trim() || (item.name.includes('@') ? item.name.trim() : t('Other device accounts', 'Tài khoản khác trên máy'));
    if (!deviceAccounts.has(label.toLowerCase())) deviceAccounts.set(label.toLowerCase(), label);
  });
  const deviceAccountLabels = [...deviceAccounts.values()];
  const stateLabel = busy ? t('Updating…', 'Đang cập nhật…') : needsPermission ? t('Reconnect required', 'Cần cấp lại quyền') :
    quotaPaused ? t('Sync paused', 'Tạm dừng đồng bộ') : syncCode || activeError ? t('Not updated', 'Chưa cập nhật được') :
    !connected ? t('Choose a calendar', 'Chọn lịch để sử dụng') : updatedAt ? `${t('Updated', 'Đã cập nhật')} ${new Date(updatedAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}` : t('Waiting for first update', 'Đang chờ cập nhật lần đầu');
  const compactDateLabel = width / fontScale < 315;
  const compactForm = width / fontScale < 300;
  const closeEditor = (discard = false) => {
    if (googleWorking.current) return;
    if (batchWritingRef.current) return;
    if (scopeLoading) return;
    if (saveRef.current?.phase === 'saving') return;
    if (!discard && pane === 'form' && !saveRef.current && initialForm.current &&
      (prefilledForm.current || formDraftChanged(initialForm.current, formDraftState(draft, createTargets), explicitColor.current))) {
      Keyboard.dismiss(); setDiscardConfirmation(true); return;
    }
    if (pane === 'delete' && saveRef.current?.phase === 'recover' && (source === 'device' || ['failed', 'cancelled'].includes(calendar.operation?.state || ''))) {
      saveRef.current = null; setSave(null); deleteInput.current = null;
    }
    Keyboard.dismiss();
    setDiscardConfirmation(false);
    if (externalReview && externalReview !== consumedReview.current) pausedReview.current = externalReview;
    if (editorOnly && reviewSourceUsable && pane && !['form', 'batch', 'batchDiscard'].includes(pane)) { setPane('form'); return; }
    setPane(null);
    if (editorOnly) onEditorClose?.();
  };
  const close = () => closeEditor();
  const finishConnection = () => {
    if (externalReview && setupReview.current === externalReview) {
      pausedReview.current = null;
      if (consumedReview.current !== externalReview) setPane(null);
    } else close();
  };
  /** One toast for a full success; the event's day is opened behind it. */
  const announceCreated = (names: string[], date: string, reminderUnconfirmed = false) => {
    if (parseDate(date)) setSelected(date);
    const text = names.length === 1 ? t(`Created · ${names[0]}`, `Đã tạo · ${names[0]}`) : t(`Created in ${names.length} calendars`, `Đã tạo ở ${names.length} lịch`);
    if (reminderUnconfirmed) feedback.show(`${text}. ${t('Reminder not confirmed.', 'Chưa xác nhận lời nhắc.')}`, 'info'); else feedback.show(text);
    onCreated?.(date);
  };
  const finishSave = (notice?: string) => {
    const completed = saveRef.current;
    initialForm.current = null; prefilledForm.current = false; editorIdentity.current = null; setDiscardConfirmation(false);
    saveRef.current = null; setSave(null); deleteInput.current = null; setPane(previous => previous === 'form' || previous === 'delete' ? null : previous);
    if (completed?.kind === 'create') announceCreated([completed.source === 'google' ? calendar.status?.calendarName || 'Google Calendar' : formCalendar ? calendarLabel(formCalendar, bindings) : t('Device calendar', 'Lịch trên máy')], draft.date);
    else if (completed?.kind) feedback.show(notice ?? (completed.kind === 'delete' ? t('Event deleted.', 'Đã xóa sự kiện.') : t('Event updated.', 'Đã cập nhật sự kiện.')));
  };
  const googleEntry = async (mode: 'entry' | 'continue' | 'other' = 'entry') => {
    if (googleWorking.current) return;
    const ticket = flowEpoch.current.value;
    const owner = noticeOwner;
    const valid = () => screenAlive.current && ticket === flowEpoch.current.value;
    googleWorking.current = true; setConfirming(true); setGoogleAction(mode); setGoogleFlowError(false);
    try {
      const state = calendar.status || await calendar.inspect();
      if (!valid()) return;
      if (!state) { setGoogleFlowError(true); setPane('sources'); return; }
      const known = state.status !== 'disconnected';
      if (mode === 'entry' && known) { setPane('googleAccount'); return; }
      setPane(known ? 'googleAccount' : 'sources');
      const result = mode === 'continue' && ['connected', 'quota_paused'].includes(state.status) && !/PERMISSION|RECONNECT|OFFLINE_GRANT/.test(`${state.error || ''}:${calendar.actionError || ''}`) ? await calendar.continueConnection(state.accountEmail || undefined) :
        mode === 'continue' && state.accountEmail ? await calendar.connect(state.accountEmail) : await calendar.connect();
      if (!valid()) return;
      if (result?.calendarId && ['connected', 'quota_paused'].includes(result.status)) {
        if (await setSource('google') && screenAlive.current && owner === noticeOwnerRef.current) { setPane(null); feedback.show(t('Calendar connected.', 'Đã kết nối lịch.')); }
      } else { setGoogleFlowError(true); setPane(known ? 'googleAccount' : 'sources'); }
    } catch { if (valid()) { setGoogleFlowError(true); } }
    finally { googleWorking.current = false; if (screenAlive.current) { setConfirming(false); setGoogleAction(null); } }
  };
  const throttleNotified = useRef(false);
  useEffect(() => {
    if (!refreshLocked) { throttleNotified.current = false; return; }
    if (throttleNotified.current || !calendar.status?.manualRefresh) return;
    throttleNotified.current = true;
    feedback.show(calendar.status.manualRefresh.reason === 'unavailable' ? t('Cannot check the refresh limit. Try again when connected.', 'Chưa kiểm tra được hạn mức làm mới. Thử lại khi có kết nối.') : t('Refresh limit reached. It will unlock when the limit resets.', 'Đã chạm hạn mức làm mới. Nút sẽ mở lại khi hết thời gian giới hạn.'), 'info');
  }, [source, refreshLocked, calendar.status?.manualRefresh?.reason]);
  const lastRefreshNotice = useRef<string | null>(null);
  useEffect(() => {
    if (source === 'google' && calendar.refreshReceipt && lastRefreshNotice.current !== calendar.refreshReceipt) {
      lastRefreshNotice.current = calendar.refreshReceipt; feedback.show(t('Calendar refreshed.', 'Đã làm mới lịch.'));
    }
  }, [source, calendar.refreshReceipt]);
  const reminderMinutes = draft.reminderMinutes === undefined ? editing?.reminderMinutes : draft.reminderMinutes;
  const needsLocalReminder = formActive && source === 'device' && typeof reminderMinutes === 'number' &&
    (editing ? formCalendar?.localOnly === true : targets.some(item => item.localOnly));
  const [exactReminderAccess, setExactReminderAccess] = useState<boolean | null>(null);
  const [reminderAccessError, setReminderAccessError] = useState(false);
  useEffect(() => {
    let active = true;
    setExactReminderAccess(null); setReminderAccessError(false);
    if (!needsLocalReminder) return () => { active = false; };
    const refresh = async () => {
      try {
        const allowed = await deviceCalendar.reminderAccess();
        if (active) { setExactReminderAccess(allowed); setReminderAccessError(false); }
        await deviceCalendar.reconcileReminders();
      } catch { if (active) setReminderAccessError(true); }
    };
    void refresh();
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { active = false; subscription.remove(); };
  }, [needsLocalReminder]);
  const reminderWarning = t("Event saved, but the reminder could not be confirmed.", "Đã lưu sự kiện, nhưng chưa xác nhận được lời nhắc.");
  const finishBatch = (result: typeof device.createBatch | undefined) => {
    // Without a full success the dialog lists each calendar and keeps recovery available.
    if (!result?.children.length || !batchComplete(result)) { setPane('batch'); return; }
    initialForm.current = null; prefilledForm.current = false; editorIdentity.current = null; setDiscardConfirmation(false); setPane(null);
    announceCreated(result.children.map(child => calendarLabel(child.calendar, bindings)), result.children[0].input.date, result.children.some(child => child.reminderUnconfirmed));
    if (editorOnly) onEditorClose?.();
  };
  const [alsoUpdate, setAlsoUpdate] = useState(true);
  const linkedTo = (event?: CalendarItem | null) => source === 'device' && event && device.linkedCopies?.(event) || { copies: [], missing: 0 };
  const editCopies = linkedTo(editing), editPending = source === 'device' && device.editBatch && !editComplete(device.editBatch) ? device.editBatch : null;
  const finishEdits = (result: EditBatch) => {
    const clean = result.children.every(child => child.state === 'done' && !child.kept && !child.reminderUnconfirmed), count = result.children.length;
    if (clean) finishSave(t(`Updated in ${count} calendars`, `Đã cập nhật ở ${count} lịch`));
    else { initialForm.current = null; prefilledForm.current = false; editorIdentity.current = null; saveRef.current = null; setSave(null); setPane('edits'); }
    return clean;
  };
  const resumeEdits = async () => {
    if (batchWritingRef.current) return;
    const ticket = flowEpoch.current.value; batchWritingRef.current = true; setBatchWriting(true);
    try {
      const result = await device.updateCopies();
      if (screenAlive.current && ticket === flowEpoch.current.value && result?.saved && finishEdits(result.batch)) { setPane(null); feedback.show(t(`Updated in ${result.batch.children.length} calendars`, `Đã cập nhật ở ${result.batch.children.length} lịch`)); }
    } finally { batchWritingRef.current = false; if (screenAlive.current) setBatchWriting(false); }
  };
  const batchReview = useRef<string | null>(null);
  const reportBatch = (result: typeof device.createBatch | undefined) => {
    if (batchReview.current && result?.children.some(child => child.state === 'done')) { void onReviewSave?.(batchReview.current, 'saved'); batchReview.current = null; }
  };
  // Also covers a Google save confirmed after the form closed or the app restarted.
  useEffect(() => {
    const operation = calendar.operation;
    if (operation?.state === 'done' && operation.event) void onReviewSave?.(operation.clientRequestId, 'saved');
    else if (operation?.state === 'failed' || operation?.state === 'cancelled') void onReviewSave?.(operation.clientRequestId, 'failed');
  }, [calendar.operation]);
  const recoverSave = (error: string) => {
    const current = saveRef.current;
    if (current) { const next = { ...current, phase: 'recover' as const, error }; saveRef.current = next; setSave(next); }
  };
  useEffect(() => {
    if (!save || save.source !== 'google' || !calendar.operation || calendar.operation.clientRequestId !== save.id) return;
    if (calendar.operation.state === 'done' && (calendar.operation.event || calendar.operation.deletedId)) finishSave();
    else if (['failed', 'paused', 'cancelled', 'unknown'].includes(calendar.operation.state) || calendar.operation.state === 'waiting' && calendar.operation.error)
      recoverSave(calendar.operation.error || 'CALENDAR_UNKNOWN_RESULT');
  }, [calendar.operation, save?.id, save?.phase]);
  useEffect(() => {
    if (!saving) return;
    let elapsed = 0, last = Date.now();
    const timer = setInterval(() => { const time = Date.now(); if (AppState.currentState === 'active') elapsed += Math.min(time - last, 1000); last = time;
      if (elapsed >= 30000) { recoverSave('CALENDAR_SAVE_WAITING'); clearInterval(timer); }
    }, 500);
    return () => clearInterval(timer);
  }, [save?.id, saving]);
  const choose = (target: 'date' | 'endDate' | 'start' | 'end') => { Keyboard.dismiss(); setPane(target); };
  const confirmSource = async () => {
    if (!selection || confirming) return;
    setConfirming(true);
    try {
      const chosen = selection.source === 'device' ? await device.select(selection.calendar) :
        calendar.status?.status === 'connected' && calendar.status.calendarId === selection.id ? calendar.status : await calendar.select(selection.id);
      if (chosen && await setSource(selection.source)) { setSelection(null); finishConnection(); feedback.show(t('Calendar selected.', 'Đã chọn lịch.')); }
    } finally { setConfirming(false); }
  };
  const readOnly = (event: CalendarItem) => source === 'device' && originCalendar(event)?.writable === false;
  /** Starts a new, unrelated event. Notes are never copied; a rule is kept only when it is complete and fits this date. */
  const copyDraft = (event: CalendarItem): CalendarDraft => {
    let recurrence: CalendarDraft['recurrence'] = null;
    if (readOnly(event) && event.recurrence?.count === undefined) try { recurrence = normalizeRepeat(event.recurrence, event.date); } catch { /* Copy this occurrence only. */ }
    return { title: event.title, date: event.date, endDate: event.allDay ? nextCalendarDate(event.endDate, -1) : event.endDate, start: event.allDay ? '09:00' : event.start, end: event.allDay ? '10:00' : event.end,
      allDay: event.allDay, ...(event.location ? { location: event.location } : {}), recurrence, colorKey: null };
  };
  const openDraft = (event?: CalendarItem, scope?: 'instance' | 'series', copyOf?: CalendarItem) => {
    if (event && editPending && linkedTo(event).copies.length) { setPane('edits'); return; }
    if (!event && source === 'device' && device.createBatch && !batchComplete(device.createBatch)) { setPane('batch'); return; }
    if (!connected) { setPane('add'); return; }
    if (source === 'device' && !(event ? originCalendar(event)?.writable : bindings.some(item => item.writable))) { setPane('device'); return; }
    if (source === 'google' && calendar.operation && !['done', 'cancelled', 'failed'].includes(calendar.operation.state)) {
      const pendingSave = { id: calendar.operation.clientRequestId, source, phase: 'recover' as const, error: 'CALENDAR_OPERATION_PENDING' };
      saveRef.current = pendingSave; setSave(pendingSave); setPane('form'); return;
    }
    Keyboard.dismiss(); setSave(null); saveRef.current = null; setMutationScope(scope); setEditing(event || null); setDraftCalendar(event ? originCalendar(event) : device.binding); setRequestId(randomUUID()); setErrors({});
    explicitColor.current = false; setReadyPalette(''); setNotes(null); setProposedTitle(null); setAlsoUpdate(true);
    const target = device.binding?.writable ? device.binding : copyOf ? bindings.find(item => item.writable) : undefined;
    const nextTargets: CreateTargets = !event && target ? { [accountKey(target)]: target } : {};
    const nextDraft: CalendarDraft = event ? { title: event.title, date: event.date, endDate: event.allDay ? nextCalendarDate(event.endDate, -1) : event.endDate, start: event.allDay ? '09:00' : event.start, end: event.allDay ? '10:00' : event.end,
      allDay: event.allDay, reminderMinutes: event.reminderMinutes, ...(scope !== 'instance' ? { recurrence: event.recurrence || null } : {}), ...(event.colorEditable === false || source === 'device' && !event.colorKey ? {} : { colorKey: event.colorKey || null }) } : copyOf ? copyDraft(copyOf) : { title: '', date: selected, endDate: selected, start: '09:00', end: '10:00', allDay: false, recurrence: null, colorKey: null };
    initialForm.current = formDraftState(nextDraft, nextTargets as Record<string, DeviceCalendar | null>); prefilledForm.current = Boolean(copyOf); editorIdentity.current = currentEditorIdentity; setDiscardConfirmation(false);
    setCreateTargets(nextTargets); setDraft(nextDraft); setPane('form');
  };
  const chooseScope = async (scope: 'instance' | 'series') => {
    if (!detail || scopeLoading) return;
    setScopeLoading(true); setScopeError(false);
    try {
      const sourceAt = source, target = detail;
      if (source === 'device' && !originCalendar(target)) { setScopeError(true); return; }
      const value = scope === 'series' ? await (source === 'device' ? device.inspectEvent(target.recurringEventId!, originCalendar(target) || undefined) : calendar.inspectEvent(target.recurringEventId!)) : target;
      if (!value?.editable || sourceAt !== source || !value.etag) { setScopeError(true); return; }
      setMutationScope(scope);
      if (scopeAction === 'edit') openDraft(value, scope); else { setDetail(value); deleteInput.current = null; setPane('delete'); }
    } catch { setScopeError(true); } finally { setScopeLoading(false); }
  };
  const submit = async () => {
    if (saveRef.current || batchWritingRef.current) return;
    try {
      if (!activeZone || appTimezone() !== activeZone) throw new Error('CALENDAR_TIMEZONE_CHANGED');
    } catch (cause) { feedback.show(message((cause as Error).message), 'error'); return; }
    if (!editing && !createColorReady) return;
    const invalid = validateDraft({ ...draft, recurrence: undefined });
    if (!Object.keys(invalid).length) Object.assign(invalid, validateDraft(ruleDraft));
    setErrors(invalid);
    const first = (['title', 'location', 'date', 'endDate', 'start', 'end'] as const).find(key => invalid[key]);
    if (first) { if (first === 'title') titleRef.current?.focus(); else if (first === 'location') locationRef.current?.focus(); else choose(first); return; }
    if (Object.keys(invalid).length) return;
    try {
      if (!draft.allDay) { wallInstant(draft.date, draft.start, activeZone); wallInstant(draft.endDate || draft.date, draft.end, activeZone); }
    } catch (cause) { feedback.show(message((cause as Error).message), 'error'); return; }
    if (source === 'device' && !editing) {
      if (!targets.length || targets.length !== Object.keys(createTargets).length || !device.batchRestored) return;
      Keyboard.dismiss(); batchWritingRef.current = true; setBatchWriting(true);
      try { const ticket = flowEpoch.current.value; if (onReviewSave) { batchReview.current = requestId; await onReviewSave(requestId, 'started'); if (!screenAlive.current || ticket !== flowEpoch.current.value) { batchReview.current = null; void onReviewSave(requestId, 'failed'); return; } } const result = await device.createCopies({ ...draft, colorKey: createColorKey }, targets); reportBatch(result); if (screenAlive.current && ticket === flowEpoch.current.value) finishBatch(result); } finally { batchWritingRef.current = false; if (screenAlive.current) setBatchWriting(false); }
      return;
    }
    const calendarId = source === 'device' ? formCalendar?.id : calendar.status?.calendarId;
    if (!activeZone || !calendarId) return;
    Keyboard.dismiss();
    // A series retains its original rule zone even when viewed from another zone.
    const { location, colorKey, ...content } = ruleDraft;
    const input = { ...content, ...(editing ? colorKey !== undefined ? { colorKey } : {} : createColorKey ? { colorKey: createColorKey } : {}), ...(location !== undefined && canSaveLocation ? { location: location.trim() } : {}), clientRequestId: requestId, confirmed: true as const, timezone: scheduleZone || activeZone,
      calendarId, generation: source === 'device' ? 0 : calendar.status!.generation,
      ...(source === 'device' ? { deviceIdentity: formCalendar?.identity } : {}),
      ...(editing ? { eventId: source === 'device' ? editing.nativeId : editing.id, etag: editing.etag } : {}),
      ...(mutationScope ? { scope: mutationScope, originalStartTime: editing?.originalStartTime } : {}) };
    const next = { id: requestId, source, phase: 'saving' as const, kind: editing ? 'edit' as const : 'create' as const }; saveRef.current = next; setSave(next);
    try {
      if (source === 'device' && editing && alsoUpdate && mutationScope !== 'instance' && editCopies.copies.length) {
        const result = await device.updateCopies(input, editing, editCopies.copies, colors.find(color => color.key === input.colorKey)?.color);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (result?.saved) finishEdits(result.batch); else recoverSave(result?.error || 'DEVICE_CALENDAR_UNKNOWN_RESULT');
      } else if (source === 'device') {
        const result = await device.submit(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (result?.saved) finishSave(result.reminderUnconfirmed ? reminderWarning : undefined);
        else recoverSave(result?.error || 'DEVICE_CALENDAR_UNKNOWN_RESULT');
      } else {
        if (!editing && onReviewSave) {
          const ticket = flowEpoch.current.value; await onReviewSave(requestId, 'started');
          // The account or source changed before anything was written.
          if (!screenAlive.current || ticket !== flowEpoch.current.value) {
            void onReviewSave(requestId, 'failed'); if (saveRef.current?.id === requestId) { saveRef.current = null; if (screenAlive.current) setSave(null); }
            return;
          }
        }
        const result = await calendar.submit(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (!result) recoverSave('CALENDAR_UNKNOWN_RESULT');
      }
    } catch { recoverSave(source === 'device' ? 'DEVICE_CALENDAR_UNKNOWN_RESULT' : 'CALENDAR_UNKNOWN_RESULT'); }
  };
  const applyRepeat = (recurrence: CalendarDraft['recurrence'], date: string) => {
    try {
      const offset = Math.round((Date.parse(date + 'T12:00:00Z') - Date.parse(ruleDraft.date + 'T12:00:00Z')) / 86400000);
      const changed = { ...ruleDraft, recurrence, date, endDate: nextCalendarDate(ruleDraft.endDate || ruleDraft.date, offset) };
      setDraft(activeZone && scheduleZone ? projectDraftZone(changed, scheduleZone, activeZone) : changed);
    } catch (cause) { feedback.show(message((cause as Error).message), 'error'); }
  };
  const removeEvent = async () => {
    if (saveRef.current?.phase === 'saving' || !detail?.editable || !detail.etag) return;
    const calendarId = source === 'device' ? originCalendar(detail)?.id : calendar.status?.calendarId;
    const eventId = source === 'device' ? detail.nativeId : detail.id;
    if (!calendarId || !eventId) return;
    const input: CalendarDelete = deleteInput.current || { kind: 'delete', clientRequestId: randomUUID(), confirmed: true, calendarId,
      generation: source === 'device' ? 0 : calendar.status!.generation, eventId, etag: detail.etag, ...(source === 'device' ? { deviceIdentity: originCalendar(detail)?.identity } : {}),
      ...(mutationScope ? { scope: mutationScope, originalStartTime: detail.originalStartTime } : {}) };
    deleteInput.current = input;
    const next = { id: input.clientRequestId, source, phase: 'saving' as const, kind: 'delete' as const }; saveRef.current = next; setSave(next);
    try {
      if (source === 'device') {
        const result = await device.remove(input);
        if (saveRef.current?.id !== input.clientRequestId) return;
        if (result?.saved) finishSave(); else recoverSave(result?.error || 'DEVICE_CALENDAR_UNKNOWN_RESULT');
      } else if (!await calendar.submit(input)) recoverSave('CALENDAR_UNKNOWN_RESULT');
    } catch { recoverSave('CALENDAR_UNKNOWN_RESULT'); }
  };
  const message = (code: string) => {
    if (code === 'CALENDAR_CLEANUP_PENDING') return t('Previous Google Calendar access is still being cleaned up. Try connecting again shortly.', 'Đang hoàn tất việc thu hồi quyền Google Calendar cũ. Vui lòng thử kết nối lại sau.');
    if (/DST_GAP|DST_AMBIGUOUS/.test(code)) return t('This local time is missing or repeated by daylight saving. Choose another time.', 'Giờ này không tồn tại hoặc bị lặp do đổi giờ mùa hè. Hãy chọn giờ khác.');
    if (/TIMEZONE/.test(code)) return t('Time zone changed or unavailable. Check Settings and review again.', 'Múi giờ đã đổi hoặc không khả dụng. Kiểm tra phần Cài đặt và xem lại lịch.');
    if (code.includes('DEVICE_CALENDAR')) {
      if (code.includes('STORAGE')) return t('Could not save recovery progress. Review the results before trying again.', 'Chưa lưu được tiến trình khôi phục. Kiểm tra kết quả trước khi thử lại.');
      if (code.includes('OPERATION_PENDING')) return t('Review the unfinished creation before starting another.', 'Kiểm tra lượt tạo chưa hoàn tất trước khi tạo thêm.');
      if (code.includes('PERMISSION') || code.includes('WRITE_REQUIRED')) return t('Allow Calendar access in Android settings, then try again.', 'Cho phép truy cập Lịch trong cài đặt Android rồi thử lại.');
      if (code.includes('READ_ONLY')) return t('Choose a writable calendar to create tasks.', 'Chọn lịch có quyền chỉnh sửa để tạo công việc.');
      if (code.includes('COLOR_RESET_UNSUPPORTED')) return t('Reset the existing event color in the source calendar app.', 'Hãy bỏ màu riêng hiện có trong ứng dụng lịch nguồn.');
      if (code.includes('REMOVED') || code.includes('SOURCE_CHANGED')) return t('This calendar is no longer available. Choose a source again.', 'Nguồn lịch đã thay đổi hoặc không còn. Vui lòng chọn lại.');
      if (code === 'DEVICE_CALENDAR_REMINDER_UNSUPPORTED') return t('This calendar does not support the selected reminder. Save without changing reminders.', 'Lịch này không hỗ trợ lời nhắc đã chọn. Bạn có thể lưu mà không đổi lời nhắc.');
      if (code.includes('UNKNOWN')) return t('Save not confirmed. Check the device calendar before creating again.', 'Chưa xác nhận lưu. Kiểm tra lịch trên máy trước khi tạo lại.');
      if (code.includes('CONFLICT')) return t('This event changed. Refresh before editing again.', 'Sự kiện đã thay đổi. Làm mới trước khi sửa lại.');
      if (code.includes('REBUILD')) return t('Rebuild the Android app for device calendars.', 'Cần cập nhật ứng dụng để dùng lịch trên máy.');
      return t('Cannot access this device calendar. Try again or choose another calendar.', 'Chưa truy cập được lịch trên máy. Thử lại hoặc chọn lịch khác.');
    }
    if (code.includes('NOT_CONFIGURED')) return t('Calendar is not configured on the server yet.', 'Máy chủ chưa được cấu hình Calendar.');
    if (code.includes('REBUILD')) return t('Rebuild the Android app to enable Calendar connection.', 'Cần cập nhật ứng dụng Android để kết nối Google Calendar.');
    if (code.includes('CANCELLED')) return t('Account selection cancelled. The previous connection is unchanged.', 'Đã hủy chọn tài khoản. Kết nối trước đó được giữ nguyên.');
    if (code.includes('CANCELLED')) return t('Connection cancelled. Your calendar is unchanged.', 'Đã hủy kết nối. Lịch của bạn chưa thay đổi.');
    if (code.includes('CONFLICT')) return t('This event changed elsewhere. Refresh before editing again.', 'Lịch đã được sửa ở nơi khác. Làm mới trước khi sửa lại.');
    if (code.includes('QUOTA') || code.includes('RATE_LIMIT') || code.includes('PAUSED')) return t('Sync is paused to respect usage limits.', 'Đồng bộ đang tạm dừng do giới hạn sử dụng.');
    if (code.includes('DST')) return t('This time is skipped or repeated by daylight saving. Choose another time.', 'Giờ này bị bỏ qua hoặc lặp do đổi giờ mùa hè. Vui lòng chọn giờ khác.');
    if (code.includes('PERMISSION') || code.includes('RECONNECT') || code.includes('OFFLINE_GRANT')) return t('Calendar access needs to be granted again.', 'Cần cấp lại quyền truy cập Calendar.');
    if (code.includes('PENDING')) return t('Check the pending change before creating another.', 'Kiểm tra thay đổi đang xử lý trước khi tạo thêm.');
    if (code === 'CALENDAR_SYNC_WAITING') return t('The update is taking longer. Your events are still shown. Try again shortly.', 'Cập nhật đang mất nhiều thời gian. Lịch cũ vẫn được giữ. Bạn có thể thử lại sau.');
    if (code === 'CALENDAR_SAVE_WAITING') return t('Still waiting for confirmation. Closing does not cancel this request.', 'Vẫn đang chờ xác nhận. Đóng cửa sổ không hủy yêu cầu.');
    if (code.includes('UNKNOWN_RESULT')) return t('The result is not confirmed. Check its status before repeating this action.', 'Chưa xác nhận được kết quả. Kiểm tra trạng thái trước khi thực hiện lại.');
    return t('Could not complete the request. Check your connection and try again.', 'Chưa hoàn tất yêu cầu. Kiểm tra kết nối rồi thử lại.');
  };
  const copyMessage = (code: string) => code.includes('CONFLICT') ? t('This copy was changed elsewhere, so it was left as it is.', 'Bản này đã được sửa ở nơi khác nên được giữ nguyên.') :
    code.includes('REMOVED') ? t('This copy was deleted.', 'Bản này đã bị xóa.') : code.includes('READ_ONLY') ? t('This calendar is now read-only.', 'Lịch này hiện chỉ cho xem.') :
    /EDIT_UNSUPPORTED|SCOPE_INVALID/.test(code) ? t("Lens can't edit this copy safely.", 'Lens không thể sửa bản này an toàn.') : message(code);
  const iconButton = (name: string, label: string, onPress: () => void, disabled = false, size = 20) => <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
    style={({ pressed }) => ({ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', opacity: disabled ? .45 : pressed ? .6 : 1 })}><AppIcon name={name} color={primary} size={size} /></Pressable>;
  const fieldError = (error: DraftErrors[keyof CalendarDraft]) => error === 'order' ? t('End must be after start.', 'Giờ kết thúc phải sau giờ bắt đầu.') :
    error === 'date' ? t('Choose a date from 2026 to 2100.', 'Chọn ngày từ năm 2026 đến 2100.') : t('Check this field.', 'Vui lòng kiểm tra ô này.');
  const colorOverlay = pane === 'color' ? <>
    <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text variant="titleLarge" accessibilityRole="header" style={{ flex: 1, fontWeight: '700' }}>{t('Choose event color', 'Chọn màu sự kiện')}</Text>{iconButton('close', t('Close event colors', 'Đóng màu sự kiện'), () => setPane('form'), Boolean(save))}</View>
    {creating && source === 'device' && (!targets.length || targets.length !== Object.keys(createTargets).length) ? <>
      <Text>{t('Choose an account before choosing its event color.', 'Chọn tài khoản và lịch trước khi chọn màu sự kiện.')}</Text>
      <Button onPress={() => setPane('form')}>{t('Choose accounts', 'Chọn tài khoản')}</Button>
    </> : <><ColorPicker colors={colors} value={draft.colorKey} loading={paletteLoading} error={paletteError} onRetry={() => void loadColors()} onCancel={() => setPane('form')} onConfirm={colorKey => { explicitColor.current = true; setDraft(previous => ({ ...previous, colorKey })); setPane('form'); }} />
      {creating && source === 'device' && !paletteLoading && !colors.length && <Button onPress={() => setPane('form')}>{t('Choose compatible accounts', 'Chọn lại tài khoản phù hợp')}</Button>}</>}
  </> : undefined;
  const formSaveDisabled = busy || !connected || !createColorReady || source === 'device' &&
    (editing ? !formCalendar?.writable : !catalogReady || catalogLoading || catalogError || !device.batchRestored || !targets.length ||
      targets.length !== Object.keys(createTargets).length || targets.some(item => !createOptions.some(option => option.id === item.id && option.identity === item.identity && option.writable)));
  const formActions = <>
    <Button style={compactForm ? { width: '100%' } : { flexGrow: 1, flexBasis: 80 }} contentStyle={{ minHeight: 48 }} onPress={close}>{t('Cancel', 'Hủy')}</Button>
    {!save && <Button mode="contained" style={compactForm ? { width: '100%' } : { flexGrow: 2, flexBasis: 160 }} disabled={formSaveDisabled}
      accessibilityLabel={editing ? t('Confirm changes', 'Xác nhận thay đổi') : t('Confirm and create', 'Xác nhận tạo lịch')}
      contentStyle={{ minHeight: 48 }} onPress={() => void submit()}>{editing ? t('Save changes', 'Lưu thay đổi') : t('Create event', 'Tạo lịch')}</Button>}
  </>;
  return <>
    {!editorOnly && <>
    <ScreenHeader title={t('Calendar', 'Lịch')} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 12, paddingBottom: 16, gap: 10, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
      {!pane && externalReview && externalReview !== consumedReview.current && <Button mode="contained-tonal" icon="calendar-outline" onPress={() => { pausedReview.current = null; setPane('add'); }}>
        {t('Continue calendar draft', 'Tiếp tục bản nháp lịch')}
      </Button>}
      {awaitingSource ? <View style={{ minHeight: 48, justifyContent: 'center' }}>
        {loadingCalendar && <ActivityIndicator size={20} accessibilityLabel={t('Loading calendar', 'Đang tải lịch')} />}
      </View> : linked ? <View style={{ flexDirection: 'row', gap: 8, alignItems: 'stretch' }}><Pressable accessibilityRole="button" accessibilityLabel={sourceLabel} accessibilityHint={t('Manage or change this calendar', 'Quản lý hoặc thay đổi lịch này')}
        onPress={() => setPane('manage')} style={({ pressed }) => ({ flex: 1, minWidth: 0, minHeight: 48, paddingHorizontal: 12, paddingVertical: 8, gap: 8, flexDirection: 'row', alignItems: 'center', borderRadius: 14,
          ...surfaceDepth(theme.dark, pressed ? 'field' : 'control'), borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant, opacity: pressed ? .85 : 1 })}>
        {source === 'google' ? <GoogleCalendarIcon size={20} /> : <AppIcon name="calendar-month-outline" color={primary} size={20} />}
        <Text numberOfLines={1} style={{ flex: 1, flexShrink: 1, color: primary, fontSize: 14, lineHeight: 20, fontWeight: '600' }}>{sourceLabel}</Text>
        <AppIcon name="chevron-down" color={primary} size={18} />
      </Pressable>
      {source === 'google' && calendar.status?.calendarId && <CalendarExportButton key={calendar.status.generation} generation={calendar.status.generation} />}
      {source === 'device' && <CalendarExportButton
        key={JSON.stringify([device.ownerKey, calendarRange(selected), appTimezone(), bindings.map(item => item.identity)])}
        generation={0}
        deviceSnapshot={device.updatedAt && !device.error ? {
          ...calendarRange(selected), generation: 0, calendarName: sourceLabel, partial: true,
          truncated: Boolean(device.readErrors?.length), items: device.events.map(event => ({
            ...event, timezone: appTimezone(), calendarName: event.deviceCalendar?.name,
          })),
        } : null} />}
      </View> : <Button mode="contained" style={{ width: '100%' }} contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Add', 'Thêm')}</Button>}
      {accessory?.(pane !== null && pane !== 'detail')}
      {sourceError && <Text style={{ color: theme.colors.error }}>{t('Could not save calendar choice. Try again.', 'Chưa lưu được lựa chọn lịch. Vui lòng thử lại.')}</Text>}
      {activeError && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{message(activeError)}</Text>}
      {source === 'device' && device.createBatch && !batchComplete(device.createBatch) && <Button mode="outlined" disabled={batchWriting} onPress={() => setPane('batch')}>{t('Review unfinished creation', 'Xem lượt tạo chưa hoàn tất')}</Button>}
      {editPending && <Button mode="outlined" disabled={batchWriting} onPress={() => setPane('edits')}>{t('Review unfinished update', 'Xem lượt cập nhật chưa hoàn tất')}</Button>}
      {syncCode && <View style={{ ...surfaceDepth(theme.dark, 'card'), paddingHorizontal: 12, paddingVertical: 8, gap: 4, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <AppIcon name="information-outline" size={18} color={primary} />
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 130, color: theme.colors.onSurfaceVariant, fontSize: 13 }}>{needsPermission ? t('Calendar access needs renewal', 'Cần cấp lại quyền truy cập lịch') : quotaPaused ? t('Sync temporarily paused', 'Đồng bộ đang tạm dừng') : t('Could not update calendar', 'Chưa cập nhật được lịch')}</Text>
          {needsPermission ? <Button compact disabled={busy} onPress={() => setPane('sources')}>{t('Reconnect', 'Cấp lại quyền')}</Button> :
            (!quotaPaused || Number.isFinite(retryAt) && retryAt > 0) && <Button compact disabled={busy || refreshLocked} onPress={() => void calendar.refresh()}>{t('Try again', 'Thử lại')}</Button>}
        </View>
        {quotaPaused && <Text style={{ color: muted, fontSize: 12 }}>{retryAt > 0 ? `${t('Next check after', 'Có thể thử lại sau')} ${new Date(retryAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}` : t('Waiting for the service limit to reset.', 'Đang chờ hạn mức dịch vụ được khôi phục.')}</Text>}
      </View>}
      {source === 'google' && calendar.operation && !saving && pane === null && <CalendarRecoveryNotice key={calendar.operation.clientRequestId}
        operation={calendar.operation} busy={busy} detail={calendar.operation.error ? message(calendar.operation.error) : undefined}
        onCheck={() => calendar.retryOperation()} onReconnect={() => setPane('sources')} />}
      <View style={{ ...surfaceDepth(theme.dark, 'card'), backgroundColor: theme.colors.surface, borderRadius: 26, paddingVertical: 10, gap: 6 }}>
        <View style={{ marginHorizontal: 8, flexDirection: 'row', alignItems: 'center' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Jump to date', 'Chọn ngày để xem lịch')} accessibilityHint={t('Open month and year picker', 'Mở lịch để chọn ngày, tháng và năm')}
            onPress={() => setPane('jump')} style={({ pressed }) => ({ flexShrink: 1, minWidth: 0, minHeight: 48, justifyContent: 'center', opacity: pressed ? .75 : 1 })}>
            <View style={{ ...surfaceDepth(theme.dark, 'control'), minHeight: 38, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 6, borderRadius: 14,
              borderWidth: 1, borderColor: theme.colors.outlineVariant, backgroundColor: theme.colors.surfaceVariant }}>
              {!compactDateLabel && <AppIcon name="calendar-month-outline" color={primary} size={16} />}
              <Text numberOfLines={1} style={{ flexShrink: 1, color: primary, fontWeight: '600', fontSize: 13 }}>{formatted(selected, { month: compactDateLabel ? 'numeric' : 'short', year: 'numeric' })}</Text>
              <AppIcon name="chevron-down" color={primary} size={14} />
            </View>
          </Pressable>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'flex-end', flexShrink: 0, marginLeft: 'auto' }}>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Today', 'Hôm nay')} onPress={() => setSelected(today)}
            style={({ pressed }) => ({ minHeight: 48, minWidth: 68, flexShrink: 0, paddingHorizontal: 8, justifyContent: 'center', alignItems: 'center', opacity: pressed ? .7 : 1 })}>
            <Text numberOfLines={1} style={{ fontSize: 13, fontWeight: '600', color: primary }}>{t('Today', 'Hôm nay')}</Text>
          </Pressable>
          {iconButton('chevron-left', t('Previous week', 'Tuần trước'), () => setSelected(navigateWeek(selected, -1)), false, 16)}
          {iconButton('chevron-right', t('Next week', 'Tuần sau'), () => setSelected(navigateWeek(selected, 1)), false, 16)}
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          {days.map(day => <Pressable key={day} accessibilityRole="button" accessibilityState={{ selected: day === selected }} accessibilityLabel={formatted(day, { weekday: 'long', day: 'numeric', month: 'long' })}
            onPress={() => setSelected(day)} style={({ pressed }) => ({ width: `${100 / columns}%`, minHeight: 56, padding: 2, opacity: pressed ? .7 : 1 })}>
            <View style={{ flex: 1, paddingVertical: 4, gap: 2, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: day === selected ? primary : theme.colors.surfaceVariant }}>
              <Text style={{ fontSize: 11, color: day === selected ? theme.colors.onPrimary : muted }}>{formatted(day, { weekday: 'short' })}</Text>
              <Text style={{ fontSize: 16, lineHeight: 22, fontWeight: '700', color: day === selected ? theme.colors.onPrimary : theme.colors.onSurface }}>{parseDate(day)!.getDate()}</Text>
            </View>
          </Pressable>)}
        </View>
      </View>
      <View style={{ ...surfaceDepth(theme.dark, 'card'), padding: 10, gap: 8, borderRadius: 18, backgroundColor: theme.colors.surface }}>
      {connected && <CalendarAgendaControls query={query} onQuery={value => setDiscoveryView({ scope: discoveryScope, query: value })} />}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text accessibilityRole="header" style={{ flex: 1, fontSize: 15, lineHeight: 22, fontWeight: '700' }}>{formatted(selected, { weekday: 'short', day: 'numeric', month: 'short' })}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={t('Refresh calendar', 'Làm mới lịch')} accessibilityState={{ disabled: Boolean(awaitingSource || syncing || busy || refreshLocked) }} disabled={Boolean(awaitingSource || syncing || busy || refreshLocked)}
          style={{ ...(!awaitingSource && !syncing && !busy && !refreshLocked ? surfaceDepth(theme.dark, 'control') : {}), minHeight: 48, borderRadius: 10, paddingHorizontal: 12, flexDirection: 'row', gap: 6, alignItems: 'center', justifyContent: 'center', backgroundColor: awaitingSource || syncing || busy || refreshLocked ? theme.colors.surfaceDisabled : theme.dark ? theme.colors.primary : glossyPrimary }}
          onPress={() => { if (source === 'device') { const ticket = flowEpoch.current.value; void device.refresh().then(done => { if (done && screenAlive.current && ticket === flowEpoch.current.value) feedback.show(t('Calendar refreshed.', 'Đã làm mới lịch.')); }); } else if (!refreshLocked) void calendar.refresh(); }}>
          <AppIcon name="refresh" size={18} color={awaitingSource || syncing || busy || refreshLocked ? theme.colors.onSurfaceDisabled : theme.colors.onPrimary} /><Text style={{ fontSize: 13, fontWeight: '600', color: awaitingSource || syncing || busy || refreshLocked ? theme.colors.onSurfaceDisabled : theme.colors.onPrimary }}>{t('Refresh', 'Làm mới')}</Text></Pressable></View>
      {syncing && <View accessibilityLiveRegion="polite" style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <ActivityIndicator size={16} accessibilityLabel={t('Syncing calendar', 'Đang đồng bộ lịch')} />
        <Text style={{ fontSize: 12, color: muted }}>{t('Updating events…', 'Đang cập nhật lịch…')}</Text>
      </View>}
      {source === 'device' && device.readErrors?.map(failure => <Text key={failure.calendar.id} style={{ color: theme.colors.error, fontSize: 12 }}>{calendarLabel(failure.calendar)}: {message(failure.code)}</Text>)}
      {searching && <Text accessibilityLiveRegion="polite" variant="bodySmall" style={{ color: muted }}>{t(`${agenda.length} loaded results`, `${agenda.length} kết quả đã tải`)}</Text>}
      {agenda.slice(0, visibleCount).map(event => <View key={event.id} style={{ gap: 6 }}>
        <Pressable accessibilityRole="button" accessibilityLabel={`${event.title}, ${event.allDay ? t('All day', 'Cả ngày') : event.start}, ${t('View details', 'Xem chi tiết')}`}
        onPress={() => { Keyboard.dismiss(); setDetail(event); setPane('detail'); }} style={({ pressed }) => ({ ...surfaceDepth(theme.dark, 'card'), padding: 12, gap: 4, minHeight: 64, borderRadius: 12,
          borderWidth: 1, borderLeftWidth: 4, borderColor: theme.colors.outlineVariant, ...eventCardAppearance(event.color || (source === 'google' ? colors.find(color => color.key === event.colorKey)?.color : undefined), theme.colors.surface, theme.colors.outlineVariant), opacity: pressed ? .75 : 1 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ flex: 1, color: primary, fontSize: 13, lineHeight: 19, fontWeight: '600' }}>{event.allDay ? t('All day', 'Cả ngày') : `${event.start} – ${event.end}`}</Text>
          {syncing ? <ActivityIndicator size={14} /> : <AppIcon name="chevron-right" size={16} color={primary} />}
        </View>
        <Text style={{ fontSize: 15, lineHeight: 22, fontWeight: '600' }}>{event.title || t('Untitled event', 'Sự kiện chưa đặt tên')}</Text>
        {source === 'device' && event.deviceCalendar && <Text style={{ color: muted, fontSize: 12 }}>{calendarLabel(event.deviceCalendar, bindings)}</Text>}
        {Boolean(event.location) && <Text style={{ color: muted, fontSize: 12, lineHeight: 18 }} numberOfLines={1}>{event.location}</Text>}
        {event.recurringEventId && <Text style={{ color: muted, fontSize: 12 }}>{t('Repeating event', 'Sự kiện lặp lại')}</Text>}
      </Pressable></View>)}
      {agenda.length > visibleCount && <Button mode="outlined" onPress={() => setVisibleCount(count => count + 20)}>{t('Show more events', 'Xem thêm sự kiện')}</Button>}
      {loadingCalendar && <Text accessibilityLiveRegion="polite" style={{ textAlign: 'center', color: muted, paddingVertical: 12 }}>{t('Loading calendar…', 'Đang tải lịch…')}</Text>}
      {!awaitingSource && !loadingCalendar && !agenda.length && <View style={{ paddingVertical: 16, gap: 8, alignItems: 'center' }}>
        <ClayIllustration kind="calendar" size={96} />
        <Text style={{ textAlign: 'center', color: muted }}>{connected ? searching ? t('No matching events in this day', 'Không tìm thấy sự kiện trong ngày này') : t('No events loaded', 'Chưa có công việc trong ngày này') : t('Choose a calendar to get started', 'Chọn lịch để bắt đầu')}</Text>
        {searching && <Button onPress={() => setDiscoveryView({ scope: discoveryScope, query: '' })}>{t('Clear search', 'Xóa tìm kiếm')}</Button>}
      </View>}
      {connected && source === 'device' && !bindings.some(item => item.writable) && <Text style={{ color: muted, textAlign: 'center', fontSize: 12 }}>{t('Read-only calendar', 'Lịch chỉ xem')}</Text>}
      {connected && <Pressable accessibilityRole="button" accessibilityLabel={t('Create task', 'Tạo công việc')}
        accessibilityState={{ disabled: source === 'device' && !bindings.some(item => item.writable) }}
        disabled={source === 'device' && !bindings.some(item => item.writable)} onPress={() => openDraft()}
        style={({ pressed }) => ({
          ...(!pressed && (source !== 'device' || bindings.some(item => item.writable)) && surfaceDepth(theme.dark, 'card')),
          minHeight: 48, borderRadius: 12, borderWidth: 1.25, borderStyle: 'dashed',
          borderColor: source === 'device' && !bindings.some(item => item.writable) ? theme.colors.outlineVariant : primary,
          backgroundColor: pressed ? theme.colors.surfaceVariant : theme.colors.surface,
          justifyContent: 'center', paddingHorizontal: 46, paddingVertical: 12 })}>
        <View pointerEvents="none" style={{ position: 'absolute', left: 16, top: 0, bottom: 0, justifyContent: 'center' }}>
          <AppIcon name="plus" size={18} color={source === 'device' && !bindings.some(item => item.writable) ? muted : primary} />
        </View>
        <Text variant="labelLarge" style={{ width: '100%', color: source === 'device' && !bindings.some(item => item.writable) ? muted : primary, textAlign: 'center' }}>{t('Create task', 'Tạo công việc')}</Text>
      </Pressable>}
      {!awaitingSource && !connected && <Button mode="contained-tonal" contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Choose calendar', 'Chọn lịch')}</Button>}
      </View>
    </ScrollView>
    </>}
    {pane && <CalendarDialog overlay={colorOverlay} onOverlayClose={() => setPane('form')}
      confirmation={discardConfirmation ? <CalendarDiscardConfirmation onContinue={() => setDiscardConfirmation(false)} onDiscard={() => closeEditor(true)} /> : undefined}
      onContinueEditing={() => setDiscardConfirmation(false)} revealBottom={pane === 'form' && repeatExpanded} savingLabel={batchWriting ? pane === 'edits' ? t('Updating the other calendars…', 'Đang cập nhật các lịch còn lại…') : t('Saving copies to selected accounts…', 'Đang lưu vào các tài khoản đã chọn…') : saving ? save.kind === 'delete' ? t('Deleting event…', 'Đang xóa sự kiện…') : save.source === 'google' ? t('Saving to Google Calendar…', 'Đang lưu vào Google Calendar…') : t('Saving to device calendar…', 'Đang lưu vào lịch trên máy…') : undefined}
      onClose={() => { if (!confirming) { if (['date', 'endDate', 'start', 'end', 'color'].includes(pane)) setPane('form'); else close(); } }} actions={pane === 'form' || pane === 'color' ? formActions : pane === 'detail' ? <>
      {detail && !detail.editable && <Button mode="contained-tonal" style={{ width: '100%' }} contentStyle={{ minHeight: 48 }} onPress={() => openDraft(undefined, undefined, detail)}>{t('Make an editable copy', 'Tạo bản sao để sửa')}</Button>}
      {detail?.editable && <Button mode="contained-tonal" style={compactForm ? { width: '100%' } : { flex: 1, minWidth: 120 }} icon="pencil-outline" contentStyle={{ minHeight: 48 }} onPress={() => { if (detail.recurringEventId) { setScopeAction('edit'); setScopeError(false); setPane('scope'); } else openDraft(detail); }}>{t('Edit', 'Chỉnh sửa')}</Button>}
      {detail?.editable && detail.etag && <Button mode="contained" buttonColor={theme.colors.error} textColor={theme.colors.onError} style={compactForm ? { width: '100%' } : { flex: 1, minWidth: 140 }} disabled={busy || Boolean(save && save.kind !== 'delete')} icon="delete-outline" contentStyle={{ minHeight: 48 }} onPress={() => { if (!save) deleteInput.current = null; setMutationScope(undefined); if (detail.recurringEventId) { setScopeAction('delete'); setScopeError(false); setPane('scope'); } else setPane('delete'); }}>{t('Delete event', 'Xóa sự kiện')}</Button>}
    </> : ['sources', 'add', 'manage'].includes(pane) ? <Button mode="contained" disabled={confirming} contentStyle={{ minHeight: 48 }} onPress={close}>{t('Close', 'Đóng')}</Button> : undefined}>
      {pane === 'jump' && <DatePicker value={selected} onCancel={close} onConfirm={date => { setSelected(date); close(); }} />}
      {pane === 'scope' && detail && <RecurringScopePicker deleting={scopeAction === 'delete'} title={detail.title}
        when={`${formatted(detail.date, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })} · ${detail.allDay ? t('All day', 'Cả ngày') : `${detail.start} – ${detail.end}`}`}
        source={source === 'device' ? originCalendar(detail) ? calendarLabel(originCalendar(detail)!, bindings) : t('Device calendar', 'Lịch trên máy') : googleLabel}
        repeat={detail.recurrence ? repeatLabel(detail.recurrence, language === 'vi') : t('Repeating event', 'Sự kiện lặp lại')}
        loading={scopeLoading} error={scopeError} onClose={close} onChoose={value => void chooseScope(value)} />}
      {pane === 'delete' && <>
        <Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700' }}>{t('Delete event?', 'Xóa sự kiện?')}</Text>
        <Text>{detail?.title}</Text>
        {mutationScope && <Text style={{ fontWeight: '700' }}>{mutationScope === 'series' ? t('Delete the entire series', 'Xóa toàn bộ chuỗi lặp') : t('Delete only this occurrence', 'Chỉ xóa lần xuất hiện này')}</Text>}
        <Text style={{ color: muted }}>{t('This event will also be deleted from', 'Sự kiện cũng sẽ bị xóa khỏi')} {source === 'device' ? `${t('Device calendar', 'Lịch trên máy')} - ${originCalendar(detail) ? calendarLabel(originCalendar(detail)!, bindings) : ''}` : `Google Calendar · ${googleLabel}`}.</Text>
        {linkedTo(detail).copies.length > 0 && <Text>{t('Copies in other calendars are kept.', 'Các bản ở lịch khác vẫn được giữ.')}</Text>}
        {save?.phase === 'recover' && <CalendarRecoveryNotice key={save.id}
          operation={source === 'google' && calendar.operation?.clientRequestId === save.id ? calendar.operation : { state: 'unknown', error: save.error || null, retryAt: null }}
          busy={busy} detail={message(save.error || 'CALENDAR_UNKNOWN_RESULT')}
          onCheck={source === 'google' ? () => calendar.retryOperation() : () => removeEvent()} onReconnect={source === 'google' ? () => setPane('sources') : undefined} /> }
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" onPress={close}>{t('Cancel', 'Hủy')}</Button>
          {!save && <Button mode="contained" buttonColor={theme.colors.error} disabled={busy} onPress={() => void removeEvent()}>{t('Confirm delete', 'Xác nhận xóa')}</Button>}
        </View>
      </>}
      {pane === 'add' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Choose calendar', 'Chọn lịch')}</Text>
        <Button mode="outlined" disabled={confirming} icon="calendar-month-outline" contentStyle={{ minHeight: 48 }} onPress={() => { setPane('device'); void device.showCalendars(); }}>{t('Device calendar', 'Lịch trên máy')}</Button>
        <Button mode="outlined" disabled={confirming || calendar.busy} loading={confirming || calendar.busy} icon={() => <GoogleCalendarIcon />} contentStyle={{ minHeight: 48 }} onPress={() => void googleEntry()}>Google Calendar</Button>
      </>}
      {pane === 'manage' && <>
        <Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700' }}>{t('Calendar settings', 'Quản lý lịch')}</Text>
        <View style={{ ...surfaceDepth(theme.dark, 'card'), padding: 12, gap: 10, borderRadius: 16, backgroundColor: theme.colors.surfaceVariant }}>
          <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
            {source === 'google' ? <GoogleCalendarIcon /> : <AppIcon name="calendar-month-outline" color={primary} size={24} />}
            <View style={{ flex: 1, gap: 4 }}>
              <Text style={{ color: primary, fontWeight: '700' }}>{source === 'google' ? 'Google Calendar' : sourceLabel}</Text>
              {source === 'google' && <Text selectable style={{ color: theme.colors.onSurface, fontSize: 14 }}>{googleLabel}</Text>}
            </View>
          </View>
          {source === 'google' && activeName && activeName !== googleLabel && <Text style={{ color: muted, fontSize: 13 }}>{t('Selected calendar:', 'Lịch đang dùng:')} {activeName}</Text>}
          {source === 'device' && deviceAccountLabels.map(label => <Text key={label.toLowerCase()} selectable style={{ color: muted, fontSize: 14 }}>{label}</Text>)}
          {source === 'google' && <Text accessibilityLiveRegion="polite" style={{ color: muted, fontSize: 12 }}>{stateLabel}</Text>}
          {source === 'device' && activeError && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error, fontSize: 12 }}>{message(activeError)}</Text>}
        </View>
        <Button mode="contained-tonal" icon={() => <AppIcon name="calendar-month-outline" size={18} color={primary} />} contentStyle={{ minHeight: 48 }} onPress={() => setPane('add')}>{t('Change calendar', 'Đổi lịch')}</Button>
        <Button mode="outlined" icon="logout" textColor={theme.colors.error} style={{ borderColor: theme.colors.error }} contentStyle={{ minHeight: 48 }} onPress={() => { setDisconnectSource(source); setPane('disconnect'); }}>{t('Disconnect', 'Ngắt liên kết')}</Button>
      </>}
      {pane === 'device' && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="titleLarge" accessibilityRole="header" style={{ flex: 1, fontWeight: '700' }}>{t('Device calendar', 'Lịch trên máy')}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel={t('Close device calendars', 'Đóng lịch trên máy')} accessibilityState={{ disabled: device.busy || confirming }} disabled={device.busy || confirming} onPress={close} style={{ minWidth: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name="close" size={24} color={primary} />
          </Pressable>
        </View>
        {device.busy && <ActivityIndicator />}
        {device.error && <Text style={{ color: theme.colors.error }}>{message(device.error)}</Text>}
        {!device.busy && !device.options.length && <ClayEmptyState compact kind="calendar"
          title={t('No calendars available', 'Chưa có lịch khả dụng')}
          description={t('Add a calendar in your device Calendar app, then return to Lens.', 'Thêm lịch trong ứng dụng lịch của máy, rồi quay lại Lens.')} />}
        {(device.options.length > 0 || device.busy) && <DeviceCalendarSelection initialViewMode={device.viewMode || 'all'} options={device.options} selected={bindings} destination={device.binding?.id || null} busy={device.busy || confirming} onSave={async (items, destinationId, mode) => {
          setConfirming(true);
          try { const saved = mode === 'all' ? await device.saveSelection(items, destinationId, 'all') : await device.saveSelection(items, destinationId); if (saved && await setSource('device')) { finishConnection(); feedback.show(t('Calendar selected.', 'Đã chọn lịch.')); } }
          finally { setConfirming(false); }
        }} />}
      </>}
      {pane === 'switch' && selection && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Use this calendar?', 'Dùng lịch này?')}</Text>
        <Text style={{ fontWeight: '600' }}>{selection.source === 'device' ? selection.calendar.name : selection.name}</Text>
        <Text style={{ color: muted }}>{t('Existing events stay unchanged.', 'Các sự kiện hiện có vẫn giữ nguyên.')}</Text>
        {(device.error || calendar.error) && <Text style={{ color: theme.colors.error }}>{message((selection.source === 'device' ? device.error : calendar.error) || 'CALENDAR_UNAVAILABLE')}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" disabled={confirming} onPress={() => { setSelection(null); setPane('add'); }}>{t('Cancel', 'Hủy')}</Button>
          <Button mode="contained" disabled={confirming} loading={confirming} onPress={() => void confirmSource()}>{t('Confirm', 'Xác nhận')}</Button>
        </View>
      </>}
      {pane === 'disconnect' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>{t('Disconnect calendar?', 'Ngắt liên kết lịch?')}</Text>
        <Text>{t('Lens will stop using this source. Events and the account on your device stay unchanged.', 'Lens sẽ ngừng dùng nguồn lịch này. Sự kiện và tài khoản trên máy vẫn được giữ nguyên.')}</Text>
        {disconnectSource === 'google' && <Text>{t('To remove Google access as well, manage Lens permissions in your Google Account.', 'Để gỡ cả quyền truy cập Google, vào tài khoản Google và quản lý quyền đã cấp cho Lens.')}</Text>}
        {(disconnectSource === 'device' ? device.error : calendar.error) && <Text style={{ color: theme.colors.error }}>{message((disconnectSource === 'device' ? device.error : calendar.error)!)}</Text>}
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
          <Button mode="contained-tonal" onPress={close}>{t('Cancel', 'Hủy')}</Button>
          <Button mode="contained" buttonColor={theme.colors.error} disabled={calendar.busy || device.busy || confirming} onPress={() => { const ticket = flowEpoch.current.value; setConfirming(true); void (disconnectSource === 'device' ? device.disconnect() : calendar.disconnect()).then(done => { if (done && screenAlive.current && ticket === flowEpoch.current.value) { close(); feedback.show(t('Calendar disconnected.', 'Đã ngắt liên kết lịch.')); } }).finally(() => { if (screenAlive.current) setConfirming(false); }); }}>{t('Confirm disconnect', 'Xác nhận ngắt')}</Button>
        </View>
      </>}
      {pane === 'detail' && detail && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text variant="titleLarge" accessibilityRole="header" style={{ flex: 1, fontWeight: '700' }}>{detail.title || t('Untitled event', 'Sự kiện chưa đặt tên')}</Text>
          {iconButton('close', t('Close', 'Đóng'), close)}
        </View>
        <View style={{ ...surfaceDepth(theme.dark, 'card'), padding: 12, borderRadius: 12, gap: 6, backgroundColor: theme.colors.surfaceVariant }}>
          <Text>{formatted(detail.date, { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' })}</Text>
          <Text style={{ color: primary, fontWeight: '600' }}>{detail.allDay ? t('All day', 'Cả ngày') : `${detail.start} – ${detail.end}`}</Text>
          {detail.recurrence && <Text>{repeatLabel(detail.recurrence, language === 'vi')}</Text>}
          {activeZone && <Text style={{ color: muted, fontSize: 12 }}>{activeZone}</Text>}
          {source === 'device' && originCalendar(detail) && <Text style={{ color: muted, fontSize: 12 }}>{calendarLabel(originCalendar(detail)!, bindings)}</Text>}
        </View>
        {Boolean(detail.location) && <Text>{detail.location}</Text>}{Boolean(detail.note) && <Text style={{ color: muted }}>{detail.note}</Text>}
        {!detail.editable && <Text style={{ color: muted, fontSize: 12 }}>{readOnly(detail) ? t("This calendar is read-only, so its events can't be changed.", 'Lịch này chỉ cho xem nên không sửa được sự kiện.')
          : t("Lens can't edit this type of event safely. Edit it in its calendar app.", 'Lens không thể sửa an toàn loại sự kiện này. Hãy sửa trong ứng dụng lịch của nguồn.')}</Text>}
      </>}
      {pane === 'sources' && <>
        <Text variant="titleLarge" style={{ fontWeight: '700' }}>Google Calendar</Text>
        {calendar.status?.status === 'connected' && !needsPermission && <Text style={{ color: primary, fontWeight: '600' }}>{t('Connected', 'Đã liên kết')}{calendar.status.calendarName ? ` · ${calendar.status.calendarName}` : ''}</Text>}
        {(calendar.status?.status !== 'connected' || needsPermission) && <Text style={{ color: muted }}>{t('View and create events on a calendar you own. Calendar data is not sent to AI.', 'Xem và tạo sự kiện trên lịch bạn sở hữu. Dữ liệu lịch không gửi cho AI.')}</Text>}
        {(calendar.status?.status !== 'connected' || needsPermission) && <Button mode="contained" disabled={calendar.busy || confirming} loading={calendar.busy || confirming} icon={() => <GoogleCalendarIcon />} contentStyle={{ minHeight: 48 }} onPress={() => void googleEntry('other')}>{t('Connect Google Calendar', 'Kết nối Google Calendar')}</Button>}
        {calendar.status?.status === 'connected' && !needsPermission && <Button onPress={() => void calendar.showCalendars()}>{t('Choose calendar', 'Chọn lịch')}</Button>}
        {calendar.options.map(option => <Button key={option.id} mode={calendar.status?.calendarId === option.id ? 'contained-tonal' : 'outlined'} contentStyle={{ minHeight: 48 }} onPress={() => { setSelection({ source: 'google', id: option.id, name: option.name }); setPane('switch'); }}>{option.name}</Button>)}
        {calendar.page && <Button onPress={() => void calendar.moreCalendars()}>{t('More calendars', 'Xem thêm lịch')}</Button>}
        {calendar.status && calendar.status.status !== 'disconnected' && <Button textColor={theme.colors.error} onPress={() => { setDisconnectSource('google'); setPane('disconnect'); }}>{t('Disconnect from Lens', 'Ngắt kết nối với Lens')}</Button>}
        {(calendar.error || googleFlowError) && <Text style={{ color: theme.colors.error }}>{message(calendar.error || 'CALENDAR_UNAVAILABLE')}</Text>}
      </>}
      {pane === 'googleAccount' && <>
        <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text variant="titleLarge" accessibilityRole="header" style={{ fontWeight: '700', flex: 1 }}>Google Calendar</Text>{iconButton('close', t('Close account choice', 'Đóng chọn tài khoản'), close, confirming)}</View>
        <Button mode="contained" disabled={confirming || calendar.busy} loading={confirming && googleAction === 'continue'} contentStyle={{ minHeight: 48 }} onPress={() => void googleEntry('continue')}>{t(`Continue with ${googleLabel}`, `Tiếp tục với ${googleLabel}`)}</Button>
        <Button mode="outlined" disabled={confirming || calendar.busy} loading={confirming && googleAction === 'other'} contentStyle={{ minHeight: 48 }} onPress={() => void googleEntry('other')}>{t('Use another account', 'Dùng tài khoản khác')}</Button>
        {confirming && <Text accessibilityLiveRegion="polite">{calendar.connectionPhase === 'exchanging' ? t('Connecting the selected account…', 'Đang kết nối tài khoản đã chọn…') : calendar.connectionPhase === 'selecting' ? t('Selecting the primary calendar…', 'Đang chọn lịch chính…') : t('Opening account selection…', 'Đang mở chọn tài khoản…')}</Text>}
        {(calendar.error || googleFlowError) && <Text accessibilityLiveRegion="polite" style={{ color: theme.colors.error }}>{message(calendar.error || 'CALENDAR_UNAVAILABLE')}</Text>}
        {googleFlowError && calendar.status?.status === 'connected' && !calendar.status.calendarId && <Button disabled={confirming || calendar.busy} onPress={() => { setPane('sources'); void calendar.showCalendars(); }}>{t('Choose calendar', 'Chọn lịch')}</Button>}
      </>}
      {pane === 'batch' && <>
        <SaveProblems title={device.createBatch ? t("Some calendars weren't saved", 'Một số lịch chưa lưu được') : t("The event wasn't saved", 'Chưa lưu được sự kiện')} error={device.error ? message(device.error) : undefined}
          rows={(device.createBatch?.children || []).map(child => ({ ...child, key: child.input.clientRequestId, calendar: calendarLabel(child.calendar, bindings), error: child.error ? message(child.error) : undefined }))} />
        {!batchWriting && device.createBatch && !!batchRecovery(device.createBatch).action && <>
          <Button mode="contained" disabled={busy} onPress={async () => { if (batchWritingRef.current) return; const ticket = flowEpoch.current.value; batchWritingRef.current = true; setBatchWriting(true); try { const result = await device.createCopies(); reportBatch(result); if (screenAlive.current && ticket === flowEpoch.current.value && result) finishBatch(result); } finally { batchWritingRef.current = false; if (screenAlive.current) setBatchWriting(false); } }}>{batchRecovery(device.createBatch).action === 'continue' ? t('Continue saving', 'Tiếp tục lưu') : t('Check results', 'Kiểm tra kết quả')}</Button>
          <Button disabled={busy} onPress={() => setPane('batchDiscard')}>{t('Finish after reviewing source calendars', 'Kết thúc sau khi kiểm tra lịch nguồn')}</Button>
        </>}
        {!device.createBatch && <Button mode="contained" onPress={() => setPane('form')}>{t('Back to form', 'Quay lại form')}</Button>}
        <Button disabled={batchWriting} contentStyle={{ minHeight: 48 }} onPress={close}>{t('Close', 'Đóng')}</Button>
      </>}
      {pane === 'edits' && <>
        <SaveProblems updating title={t("Some calendars weren't updated", 'Một số lịch chưa cập nhật được')} error={device.error ? message(device.error) : undefined}
          rows={(device.editBatch?.children || []).map((child, index) => ({ ...child, key: child.calendar.id, calendar: calendarLabel(child.calendar, bindings), error: index && device.editBatch!.children[0].state !== 'done' && !child.error ? t('Waiting for the opened event.', 'Đang chờ sự kiện đã mở.') : child.error ? copyMessage(child.error) : undefined }))} />
        {editPending && <>
          <Button mode="contained" disabled={busy || batchWriting} contentStyle={{ minHeight: 48 }} onPress={() => void resumeEdits()}>{t('Try again', 'Thử lại')}</Button>
          <Button disabled={busy || batchWriting} contentStyle={{ minHeight: 48 }} onPress={async () => { if (await device.finishEditBatch()) close(); }}>{t('Leave the rest unchanged', 'Giữ nguyên các lịch còn lại')}</Button>
        </>}
        <Button disabled={batchWriting} contentStyle={{ minHeight: 48 }} onPress={close}>{t('Close', 'Đóng')}</Button>
      </>}
      {pane === 'batchDiscard' && <>
        <Text variant="titleLarge">{t('Finish this creation batch?', 'Kết thúc lượt tạo này?')}</Text>
        <Text>{t('Review all source calendars first: unconfirmed copies may already exist. This only clears recovery progress; no events will be deleted. Later creation is a new, independent request.', 'Hãy kiểm tra các lịch nguồn trước: bản chưa xác nhận có thể đã tồn tại. Chỉ xóa tiến trình khôi phục, không xóa sự kiện. Lần tạo tiếp theo là yêu cầu mới độc lập.')}</Text>
        <Button disabled={busy} onPress={() => setPane('batch')}>{t('Back', 'Quay lại')}</Button>
        <Button mode="contained" disabled={busy} onPress={async () => {
          const untouched = device.createBatch?.children.every(child => child.state === 'pending' || child.state === 'failed');
          if (await device.finishCreateBatch()) { if (untouched && batchReview.current) void onReviewSave?.(batchReview.current, 'failed'); batchReview.current = null; close(); }
        }}>{t('I reviewed the calendars — finish', 'Đã kiểm tra các lịch — kết thúc')}</Button>
      </>}
      {(pane === 'form' || pane === 'color') && <>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}><Text variant="titleLarge" style={{ flex: 1, fontWeight: '700' }}>{editing ? t('Edit event', 'Sửa sự kiện') : t('Create event', 'Tạo sự kiện')}</Text>{iconButton('close', t('Close', 'Đóng'), close, Boolean(save))}</View>
        {editorOnly && <Button mode="outlined" icon="calendar-outline" onPress={() => setPane(linked ? 'manage' : 'add')} disabled={Boolean(save)}>
          {linked ? sourceLabel : t('Choose calendar', 'Chọn lịch')}
        </Button>}
        {source === 'google' && <CalendarFormDestination source="google" title={calendar.status?.calendarName || 'Google Calendar'} subtitle={calendar.status?.accountEmail || undefined} />}
        {source === 'device' && <CalendarFormDestination source="device" title={editing ? t('Event calendar', 'Lịch của sự kiện') : t('Save to calendar', 'Lưu vào lịch')}>
          {editing ? <Text>{formCalendar ? calendarLabel(formCalendar, bindings) : t('Calendar unavailable', 'Lịch không còn khả dụng')}</Text> : <>
            <CreateDestinations options={createOptions} selected={createTargets} disabled={Boolean(save) || !catalogReady || catalogLoading || catalogError} onChange={value => { explicitColor.current = false; setReadyPalette(''); setCreateTargets(value); setDraft(previous => ({ ...previous, colorKey: null })); }} />
            {catalogLoading && <Text accessibilityLiveRegion="polite">{t('Loading device accounts…', 'Đang tải tài khoản trên máy…')}</Text>}
            {catalogError && <Text>{t('Could not load device calendars. Check Calendar permission and reopen this form.', 'Chưa tải được lịch trên máy. Kiểm tra quyền Lịch rồi mở lại biểu mẫu.')}</Text>}
          </>}
        </CalendarFormDestination>}
        {mutationScope && <Text style={{ fontWeight: '600' }}>{mutationScope === 'series' ? t('Changes apply to the entire series', 'Thay đổi áp dụng cho cả chuỗi') : t('Changes apply only to this occurrence', 'Chỉ thay đổi lần xuất hiện này')}</Text>}
        {editing && <AlsoUpdate calendars={editCopies.copies.map(copy => calendarLabel(copy.calendar, bindings))} missing={editCopies.missing} onlyThis={mutationScope === 'instance'} value={alsoUpdate} disabled={Boolean(save)} onChange={setAlsoUpdate} />}
        <View style={{ gap: 4 }}><Text>{t('Title', 'Tiêu đề')}</Text>
          <View style={{ position: 'relative' }}><TextInput ref={titleRef} mode="outlined" dense multiline submitBehavior="newline" value={draft.title} editable={!save} keyboardType="default" autoCapitalize="sentences" accessibilityLabel={t('Title', 'Tiêu đề')} placeholder={t('For example: Project discussion', 'Ví dụ: Trao đổi dự án')}
            error={Boolean(errors.title)} onChangeText={title => setDraft(previous => ({ ...previous, title }))}
            contentStyle={{ minHeight: 56, paddingTop: 12, paddingBottom: 12, paddingRight: canChooseEventColor ? 58 : 14, textAlignVertical: 'center' }} style={{ minHeight: 56, maxHeight: 160, backgroundColor: theme.colors.surfaceVariant }} outlineStyle={{ borderRadius: 12 }} />
            {canChooseEventColor && <Pressable accessibilityRole="button" accessibilityLabel={t('Event color', 'Màu sự kiện')} accessibilityHint={t('Choose a supported color. The circle shows the selected source color; existing colors are preserved when editing.', 'Chọn màu được hỗ trợ. Chấm tròn hiển thị màu nguồn đã chọn; giữ màu hiện có khi sửa.')} disabled={Boolean(save)} accessibilityState={{ disabled: Boolean(save) }} onPress={() => { Keyboard.dismiss(); setPane('color'); }}
              style={{ position: 'absolute', zIndex: 1, right: 4, top: 0, bottom: 0, width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}>
              <View style={{ width: 26, height: 26, borderRadius: 13, borderWidth: 1, borderColor: theme.colors.outline, backgroundColor: colors.find(color => color.key === draft.colorKey)?.color || (draft.colorKey === undefined ? editing?.color : undefined) || (editing ? calendarColorAffordance : theme.colors.surface) }} />
            </Pressable>}
          </View>
          {errors.title && <Text style={{ color: theme.colors.error }}>{fieldError(errors.title)}</Text>}
          {!editing && draft.title === proposedTitle && <TitleMarksNotice title={draft.title} disabled={Boolean(save)} onApply={title => { setProposedTitle(title); setDraft(previous => ({ ...previous, title })); }} />}
        </View>
        <LocationField ref={locationRef} value={draft.location ?? editing?.location ?? ''} originalLength={editing?.location?.length} disabled={Boolean(save)} error={Boolean(errors.location)}
          unsupported={!canSaveLocation && draft.location !== undefined} onChange={value => setDraft(previous => ({ ...previous, location: changedLocation(value, editing?.location) }))} />
        <CalendarFormSection icon="clock-outline" title={t('Date and time', 'Ngày và giờ')}>
        <Text variant="bodySmall" style={{ color: muted }}>{activeZone || t('Check Settings', 'Kiểm tra phần Cài đặt')}{editing?.series && editing.eventTimezone !== activeZone ? `\n${t('Series time zone', 'Múi giờ của chuỗi')}: ${editing.eventTimezone}` : ''}</Text>
        <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text>{t('All day', 'Cả ngày')}</Text><View style={{ minWidth: 64, minHeight: 48, justifyContent: 'center', alignItems: 'flex-end' }}><Switch style={{ marginRight: 0, transform: [{ scale: 1.2 }, { translateX: -3 }] }} accessibilityLabel={t('All day', 'Cả ngày')} value={Boolean(draft.allDay)} disabled={Boolean(save)} onValueChange={allDay => setDraft(previous => ({ ...previous, allDay }))} /></View></View>
        <View style={{ flexDirection: compactForm ? 'column' : 'row', borderWidth: 1, borderColor: errors.date || errors.endDate ? theme.colors.error : theme.colors.outline, borderRadius: 12 }}>
          {(['date', 'endDate'] as const).map((key, index) => <Pressable key={key} accessibilityRole="button" accessibilityLabel={key === 'date' ? t('Choose start date', 'Chọn ngày bắt đầu') : t('Choose end date', 'Chọn ngày kết thúc')} disabled={Boolean(save)} accessibilityState={{ disabled: Boolean(save) }} onPress={() => choose(key)}
            style={{ flexGrow: 1, minHeight: 72, padding: 12, gap: 8, borderLeftWidth: index && !compactForm ? 1 : 0, borderTopWidth: index && compactForm ? 1 : 0, borderColor: theme.colors.outlineVariant }}>
            <Text style={{ color: muted, fontSize: 12 }}>{key === 'date' ? t('Start date', 'Ngày bắt đầu') : draft.allDay ? t('Last included day', 'Đến hết ngày') : t('End date', 'Ngày kết thúc')}</Text>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><AppIcon name="calendar-month-outline" size={18} color={primary} /><Text style={{ flex: 1, color: primary, fontWeight: '600' }}>{formatted(key === 'date' ? draft.date : draft.endDate ?? draft.date, { day: '2-digit', month: '2-digit', year: 'numeric' }) || t('Choose date', 'Chọn ngày')}</Text></View>
          </Pressable>)}
        </View>
        {(errors.date || errors.endDate) && <Text style={{ color: theme.colors.error }}>{fieldError(errors.date || errors.endDate)}</Text>}
        {!draft.allDay && <View style={{ ...surfaceDepth(theme.dark, 'card'), flexDirection: compactForm ? 'column' : 'row', borderWidth: 1, borderColor: errors.start || errors.end ? theme.colors.error : theme.colors.outline, borderRadius: 12, backgroundColor: theme.colors.surfaceVariant }}>
          {(['start', 'end'] as const).map((key, index) => <Pressable key={key} disabled={Boolean(save)} accessibilityState={{ disabled: Boolean(save) }} accessibilityRole="button" accessibilityLabel={key === 'start' ? t('Choose start time', 'Chọn giờ bắt đầu') : t('Choose end time', 'Chọn giờ kết thúc')}
            onPress={() => choose(key)} style={{ flexGrow: 1, minHeight: 64, padding: 12, gap: 4, borderLeftWidth: index && !compactForm ? 1 : 0, borderTopWidth: index && compactForm ? 1 : 0, borderColor: theme.colors.outlineVariant }}>
            <Text style={{ color: muted, fontSize: 12 }}>{key === 'start' ? t('Start', 'Bắt đầu') : t('End', 'Kết thúc')}</Text><Text style={{ color: primary, fontWeight: '600' }}>{draft[key] || t('Choose time', 'Chọn giờ')}</Text>
          </Pressable>)}
        </View>}
        {(errors.start || errors.end) && <Text style={{ color: theme.colors.error }}>{fieldError(errors.start || errors.end)}</Text>}
        <SourceMismatchNotice notes={notes} draft={draft} />
        <RepeatSummary rule={draft.recurrence} />
        <RepeatReviewNotice notes={notes} draft={draft} disabled={Boolean(save)} onApply={applyRepeat} />
        {!overlap.invalid && !!draft.title.trim() && !save && <CalendarOverlapNotice key={`${requestId}:${draft.date}:${draft.start}:${draft.end}:${targetsKey}`} items={overlap.items} limited={overlapLimited} recurring={!!draft.recurrence || mutationScope === 'series'} />}
        </CalendarFormSection>
        <CalendarFormSection icon="bell-outline" title={t('Reminder and repeat', 'Nhắc và lặp lại')}>
        <View style={{ gap: 6 }}>
          <Pressable accessibilityRole="checkbox" accessibilityLabel={t('Set a reminder', 'Đặt nhắc lịch')}
            accessibilityState={{ checked: typeof reminderMinutes === 'number', disabled: Boolean(save) }}
            disabled={Boolean(save)}
            onPress={() => setDraft(previous => ({ ...previous, reminderMinutes: typeof reminderMinutes === 'number' ? null : 10 }))}
            style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <Text>{t('Set a reminder', 'Đặt nhắc lịch')}</Text>
            <View pointerEvents="none" importantForAccessibility="no-hide-descendants"
              style={{ minWidth: 64, minHeight: 48, justifyContent: 'center', alignItems: 'flex-end' }}>
              <Checkbox status={typeof reminderMinutes === 'number' ? 'checked' : 'unchecked'} disabled={Boolean(save)} />
            </View>
          </Pressable>
          {typeof reminderMinutes === 'number' && <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', paddingRight: 8, rowGap: 6 }}>
            {[...new Set([5, 10, 15, 30, 60, reminderMinutes])].sort((a, b) => a - b).map(minutes => <Pressable key={minutes} accessibilityRole="button"
              accessibilityState={{ selected: reminderMinutes === minutes, disabled: Boolean(save) }} disabled={Boolean(save)}
              onPress={() => setDraft(previous => ({ ...previous, reminderMinutes: minutes }))}
              style={({ pressed }) => ({ ...surfaceDepth(theme.dark, pressed ? 'field' : 'control'), width: compactForm ? '100%' : '49%',
                minHeight: 48, paddingHorizontal: 12, paddingVertical: 10, justifyContent: 'center', alignItems: 'center', borderRadius: 18,
                borderWidth: 1, borderColor: reminderMinutes === minutes ? primary : theme.colors.outlineVariant,
                backgroundColor: reminderMinutes === minutes ? theme.colors.secondaryContainer : theme.colors.surface,
                opacity: save ? .5 : pressed ? .8 : 1 })}>
              <Text variant="labelLarge" style={{ textAlign: 'center', color: reminderMinutes === minutes ? theme.colors.onSecondaryContainer : primary }}>{t(minutes + ' min before', minutes + ' phút trước')}</Text>
            </Pressable>)}
          </View>}
          {needsLocalReminder && (exactReminderAccess === false || reminderAccessError) && <View style={{ gap: 6, paddingVertical: 8 }}>
            <Text style={{ color: muted }} accessibilityLiveRegion="polite">{reminderAccessError
              ? t('Could not check reminder access. The event can still be saved, but delivery is not confirmed.', 'Chưa kiểm tra được quyền nhắc lịch. Bạn vẫn có thể lưu sự kiện, nhưng lời nhắc chưa được xác nhận.')
              : t('Allow alarms and reminders so Lens can remind you on time. Without this access, reminders may arrive late.', 'Cho phép báo thức và lời nhắc để Lens nhắc đúng giờ. Nếu chưa cho phép, thông báo có thể đến trễ.')}</Text>
            <Button mode="outlined" icon="cog-outline" disabled={Boolean(save)} onPress={() => {
              void deviceCalendar.requestReminderAccess().catch(() => setReminderAccessError(true));
            }}>{t('Reminder settings', 'Cài đặt nhắc lịch')}</Button>
          </View>}
        </View>
        {mutationScope !== 'instance' && parseDate(ruleDraft.date) && <RepeatDropdown date={ruleDraft.date} value={draft.recurrence} disabled={Boolean(save)} onExpandedChange={setRepeatExpanded} onConfirm={applyRepeat} />}
        {mutationScope !== 'instance' && <RepeatEnd rule={draft.recurrence} noEndWarning={notes?.warnings.includes('RECURRENCE_NO_END')} disabled={Boolean(save)}
          onChange={recurrence => setDraft(previous => ({ ...previous, recurrence }))} onPickDate={() => { Keyboard.dismiss(); setPane('until'); }} />}
        {errors.recurrence && <Text style={{ color: theme.colors.error }}>{t('Review the repeat settings after changing the start date.', 'Kiểm tra lại quy tắc lặp sau khi đổi ngày bắt đầu.')}</Text>}
        </CalendarFormSection>
        {save?.phase === 'recover' && <CalendarRecoveryNotice key={save.id}
          operation={save.source === 'google' && calendar.operation?.clientRequestId === save.id ? calendar.operation : { state: 'unknown', error: save.error || null, retryAt: null }}
          busy={busy} detail={message(save.error || 'CALENDAR_UNKNOWN_RESULT')}
          onCheck={save.source === 'google' ? () => calendar.retryOperation() : undefined} onReconnect={save.source === 'google' ? () => setPane('sources') : undefined} />}
        {!editing && canChooseEventColor && (paletteLoading || paletteError || !colors.length) && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text accessibilityLiveRegion="polite" style={{ flex: 1, color: muted, fontSize: 12 }}>{paletteLoading ? t('Loading supported colors…', 'Đang tải màu được hỗ trợ…') : paletteError ? t('Could not load colors. The event will use the calendar color.', 'Chưa tải được màu. Sự kiện sẽ dùng màu của lịch.') : t('No event color to choose. The calendar color will be used.', 'Không có màu để chọn. Sự kiện sẽ dùng màu của lịch.')}</Text>
          {paletteError && !paletteLoading && <Button compact accessibilityLabel={t('Reload colors', 'Tải lại màu')} disabled={Boolean(save)} onPress={() => void loadColors()}>{t('Retry', 'Thử lại')}</Button>}
        </View>}
      </>}
      {pane === 'date' && <DatePicker value={draft.date || today} onCancel={() => setPane('form')} onConfirm={date => { setDraft(previous => ({ ...previous, date, endDate: previous.endDate === '' ? '' : !previous.endDate || previous.endDate < date ? date : previous.endDate })); setPane('form'); }} />}
      {pane === 'until' && draft.recurrence && <DatePicker value={draft.recurrence.until || ruleDraft.date || today} onCancel={() => setPane('form')} onConfirm={until => {
        if (until < ruleDraft.date) { feedback.show(t('The repeat must end on or after the start date.', 'Ngày kết thúc lặp phải từ ngày bắt đầu trở đi.'), 'error'); return; }
        setDraft(previous => previous.recurrence ? { ...previous, recurrence: withRepeatEnd(previous.recurrence, until) } : previous); setPane('form'); }} />}
      {pane === 'endDate' && <DatePicker value={draft.endDate || draft.date || today} onCancel={() => setPane('form')} onConfirm={endDate => { setDraft(previous => ({ ...previous, endDate })); setPane('form'); }} />}
      {(pane === 'start' || pane === 'end') && <TimePicker key={pane} value={draft[pane] || (pane === 'start' ? '09:00' : '10:00')} label={pane === 'start' ? t('Start time', 'Giờ bắt đầu') : t('End time', 'Giờ kết thúc')}
        onCancel={() => setPane('form')} onConfirm={time => { setDraft(previous => ({ ...previous, [pane]: time })); setPane('form'); }} />}
    </CalendarDialog>}
  </>;
}
