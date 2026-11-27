import { DocumentsEmpty } from '../features/documents/components/DocumentsEmpty';
import { ClayEmptyState } from '../shared/components/ClayEmptyState';
import { surfaceDepth } from '../shared/components/surface-depth';
import type { ReactNode } from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Modal, Pressable, ScrollView, View } from 'react-native';
import { Icon, IconButton, ProgressBar, Text, useTheme } from 'react-native-paper';
import { Button } from '../shared/components/DepthControls';
import { SafeAreaView } from 'react-native-safe-area-context';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { useAuth } from '../features/auth/context/AuthProvider';
import { createCloudJobApi, type CloudFetch } from '../features/document-jobs/cloud-job-api';
import { CloudJobRuntime, type CloudReference } from '../features/document-jobs/cloud-job-runtime';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import { BackHeader } from '../shared/components/BackHeader';
import { ListLoading } from '../shared/components/ListLoading';
import { DocumentProcessingIndicator } from '../features/documents/components/DocumentProcessingIndicator';
import type { LocalFeatures } from './local-feature-runtime';
import { localFeatures } from './local-storage';
import { CalendarJobResult } from './CalendarJobResult';
import { cloudUploadBytes } from './cloud-upload-input';
import { usePushTarget } from '../features/notifications/PushTargetProvider';
import { cloudJobPresentation, newestCloudJobs, pendingCloudJob } from './cloud-job-presentation';
import { findPushedJob } from '../features/notifications/services/push-open';

/** Status-only until real processors are registered. No automatic upload, fake job or AI invocation. */
export function CloudJobsPanel({ features, shared, compact = false, inlineHistory = false, renderCompleted, hasCompleted = false, openDocument }: { features: LocalFeatures;
  shared?: { api: ReturnType<typeof createCloudJobApi>; runtime: CloudJobRuntime }; compact?: boolean; inlineHistory?: boolean; renderCompleted?: (excluded: ReadonlySet<string>) => ReactNode; hasCompleted?: boolean; openDocument?: (id: string, action?: 'view' | 'use' | 'delete') => void }) {
  const { manager } = useAuth(), { t } = usePreferences(), feedback = useFeedback();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [refs, setRefs] = useState<CloudReference[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  const pageSize = compact ? 6 : 20;
  const [open, setOpen] = useState(false), [limit, setLimit] = useState(pageSize);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true), [stale, setStale] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [review, setReview] = useState<{ jobId: string; request: number; documentId?: string } | null>(null);
  const [manualRefreshing, setManualRefreshing] = useState(false);
  const manualRefreshPending = useRef(false);
  const [names, setNames] = useState<Record<string, string>>({});
  const mounted = useRef(true), reading = useRef(false), pollOffset = useRef(0);
  const showProcessingError = useRef<(ref: CloudReference) => void>(() => {});
  showProcessingError.current = ref => feedback.show(cloudJobPresentation(ref, t).detail, 'error');
  const showRefreshError = useRef(() => {});
  showRefreshError.current = () => feedback.show(t('Could not refresh history.', 'Chưa làm mới được lịch sử.'), 'info');
  const theme = useTheme(), push = usePushTarget();
  const api = useMemo(() => shared?.api ?? createCloudJobApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL!, current: features.isCurrent,
    token: () => manager.authorized(async token => token), fetch: expoFetch as unknown as CloudFetch, allowHttp: __DEV__,
    sha256: text => digestStringAsync(CryptoDigestAlgorithm.SHA256, text),
    openInput: uri => cloudUploadBytes(new File(uri), 25_000_000),
  }), [features, manager, shared]);
  const runtime = useMemo(() => shared?.runtime ?? new CloudJobRuntime(api, localFeatures.references(features), features.isCurrent,
    () => AppState.currentState === 'active'), [api, features, shared]);
  const refresh = useCallback(async (force = false) => {
    if (reading.current || !mounted.current || !features.isCurrent() || AppState.currentState !== 'active') return;
    reading.current = true; setLoading(true);
    let failed = false;
    try {
      const list = newestCloudJobs(await runtime.list());
      if (mounted.current && features.isCurrent()) setRefs(list);
      const candidates = force ? list.filter(ref => !inlineHistory || ref.snapshot?.state !== 'failed').slice(0, open || inlineHistory ? limit : 2) : list.filter(pendingCloudJob);
      const offset = candidates.length ? pollOffset.current % candidates.length : 0;
      const batch = force ? candidates : [...candidates.slice(offset), ...candidates.slice(0, offset)].slice(0, compact ? 4 : 20);
      if (!force) pollOffset.current = offset + batch.length;
      for (const ref of batch) {
        try { await runtime.refresh(ref, force); } catch { failed = true; }
        if (!mounted.current || !features.isCurrent() || AppState.currentState !== 'active') return;
      }
      if (mounted.current && features.isCurrent()) {
        const updated = newestCloudJobs(await runtime.list());
        if (!mounted.current || !features.isCurrent()) return;
        if (inlineHistory) {
          const pending = new Set(batch.filter(pendingCloudJob).map(ref => ref.requestId));
          const failedJob = updated.find(ref => pending.has(ref.requestId) && ref.snapshot?.state === 'failed' && !ref.deleteRequested);
          if (failedJob) showProcessingError.current(failedJob);
        }
        setRefs(updated);
        if (batch.length) setStale(failed);
        if (compact && !inlineHistory && force && failed) showRefreshError.current();
      }
    } catch {
      if (mounted.current && features.isCurrent()) {
        setStale(true);
        if (compact && !inlineHistory && force) showRefreshError.current();
      }
    }
    finally { reading.current = false; if (mounted.current && features.isCurrent()) setLoading(false); }
  }, [runtime, features, open, limit, compact, inlineHistory]);
  const refreshManually = async () => {
    if (manualRefreshPending.current || reading.current) return;
    manualRefreshPending.current = true;
    setManualRefreshing(true);
    try {
      await Promise.all([refresh(true), new Promise(resolve => setTimeout(resolve, 450))]);
    } finally {
      manualRefreshPending.current = false;
      if (mounted.current) setManualRefreshing(false);
    }
  };
  useEffect(() => {
    mounted.current = true;
    void api.capabilities().then(value => { if (mounted.current && features.isCurrent()) setAvailable(value.available); })
      .catch(() => { if (mounted.current && features.isCurrent()) setAvailable(false); });
    void refresh();
    const timer = setInterval(() => { void refresh(); }, compact ? 15000 : 5000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { mounted.current = false; clearInterval(timer); sub.remove(); };
  }, [api, refresh, features, compact]);
  const grouped = new Map<string, CloudReference[]>();
  if (inlineHistory) {
    for (const ref of refs) {
      if (['failed', 'cancelled', 'deleted', 'expired'].includes(ref.snapshot?.state ?? '')) continue;
      const key = ref.source?.documentId ?? ref.requestId;
      const group = grouped.get(key);
      if (group) group.push(ref);
      else grouped.set(key, [ref]);
    }
  }
  const historyRefs = inlineHistory ? [...grouped.values()].map(group =>
    group.find(ref => ref.requestId === focused) ?? group[0]) : refs;
  const represented = new Set(historyRefs.flatMap(ref => ref.source ? [ref.source.documentId] : []));
  const fullList = focused ? [...historyRefs.filter(ref => ref.requestId === focused), ...historyRefs.filter(ref => ref.requestId !== focused)] : historyRefs;
  const visible = open || inlineHistory ? fullList.slice(0, limit) : compact ? [] : refs.slice(0, 2);
  const sourceKey = visible.map(ref => ref.source?.documentId ?? '').join('|');
  useEffect(() => {
    let alive = true;
    void (async () => {
      const result: Record<string, string> = {};
      for (const id of new Set(visible.map(ref => ref.source?.documentId).filter((id): id is string => !!id))) {
        try { result[id] = (await features.documents.read(id)).name; } catch { /* Owner-scoped source can have been removed. */ }
        if (!alive || !features.isCurrent()) return;
      }
      if (alive && features.isCurrent()) setNames(result);
    })();
    return () => { alive = false; };
  }, [sourceKey, features]);
  useEffect(() => {
    const target = push.target;
    if (!target) return;
    let alive = true;
    void (async () => {
      const list = newestCloudJobs(await runtime.list());
      const ref = findPushedJob(list, target.jobId);
      if (!alive || !features.isCurrent()) return;
      if (!ref) {
        feedback.show(t('This result is not on this device or was deleted.', 'Kết quả này không có trên máy hoặc đã bị xóa.'), 'info'); return;
      }
      try { await runtime.refresh(ref, true); } catch { if (alive) setStale(true); }
      if (!alive || !features.isCurrent()) return;
      const updated = newestCloudJobs(await runtime.list());
      if (!updated.some(item => item.requestId === ref.requestId)) return;
      setRefs(updated); setFocused(ref.requestId); setExpandedId(ref.requestId); setLimit(pageSize);
      if (!inlineHistory) setOpen(true);
    })().catch(() => undefined).finally(() => push.done(target.seq));
    return () => { alive = false; };
  }, [push.target?.seq, runtime, features, pageSize]);
  const rows = (items: CloudReference[]) => items.map(ref => {
    const value = cloudJobPresentation(ref, t);
    const color = value.tone === 'error' ? theme.colors.error
      : value.tone === 'success' ? theme.colors.primary : theme.colors.onSurfaceVariant;
    const state = ref.snapshot?.state;
    const accent = value.tone === 'error' ? theme.colors.error
      : value.tone === 'success' ? (theme.dark ? '#FFD369' : '#D69A20')
      : value.active ? (theme.dark ? '#F7B867' : '#A95F19') : theme.colors.outline;
    const title = ref.source && names[ref.source.documentId] || t('Local document', 'Tài liệu trên máy');
    const expanded = !compact || expandedId === ref.requestId;
    return <View key={ref.requestId} style={{ ...surfaceDepth(theme.dark, 'card'), gap: 10, padding: 14, paddingLeft: compact ? 20 : 14, borderRadius: 18, overflow: 'hidden',
      backgroundColor: theme.colors.surface, borderWidth: focused === ref.requestId ? 2 : 1,
      borderColor: focused === ref.requestId ? theme.colors.primary : theme.colors.outlineVariant }}>
      {compact && <View accessible={false} importantForAccessibility="no"
        style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: 7, backgroundColor: accent }} />}
      <Pressable accessibilityRole={compact ? 'button' : undefined}
        accessibilityLabel={compact ? `${title}, ${value.purpose}, ${value.status}` : undefined}
        accessibilityState={compact ? { expanded } : undefined}
        disabled={!compact} onPress={() => setExpandedId(expanded ? null : ref.requestId)}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 }}>
        <Icon source={!inlineHistory && ref.manifest.purpose === 'calendar-draft' ? 'calendar-outline' : 'file-document-outline'} size={24} color={theme.colors.primary} />
        <View style={{ flex: 1, gap: 3 }}>
          <Text variant="titleMedium" numberOfLines={2}>{title}</Text>
          {(!inlineHistory || ref.manifest.purpose !== 'calendar-draft') && <Text variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>{value.purpose}</Text>}
        </View>
        {compact && <Icon source={expanded ? 'chevron-up' : 'chevron-down'} size={18} color={theme.colors.onSurfaceVariant} />}
      </Pressable>
      {expanded && <>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 4 }}>
        <View style={{ flexGrow: 1, flexShrink: 1 }}>
      {compact && !value.deleting && value.progress === null && (state === 'processing' || state === 'uploading')
        ? <DocumentProcessingIndicator label={value.status} />
        : <Text variant="labelMedium" accessibilityLiveRegion="polite" style={{ color, alignSelf: 'flex-start',
          backgroundColor: theme.colors.surfaceVariant, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 4 }}>{value.status}</Text>}
        </View>
        {inlineHistory && !value.canReview && ref.source && openDocument && <IconButton icon="eye-outline"
          style={{ margin: 0, width: 48, height: 48 }} accessibilityLabel={t('Open source document', 'Mở tài liệu nguồn')}
          onPress={() => openDocument(ref.source!.documentId)} />}
        {value.canReview && (compact
          ? <IconButton icon="eye-outline" style={{ margin: 0, width: 48, height: 48 }}
            accessibilityLabel={t('Review extracted drafts', 'Xem bản nháp lịch')}
            onPress={() => { if (!compact) setOpen(false); setReview({ jobId: ref.snapshot!.jobId, request: Date.now(), documentId: ref.source?.documentId }); }} />
          : <Button mode="contained-tonal" onPress={() => { if (!compact) setOpen(false); setReview({ jobId: ref.snapshot!.jobId, request: Date.now(), documentId: ref.source?.documentId }); }}>
            {t('Review extracted drafts', 'Xem bản nháp đã trích')}</Button>)}
        {!value.deleting && (compact
          ? <IconButton icon="delete-outline" iconColor={theme.colors.error} style={{ margin: 0, width: 48, height: 48 }}
            accessibilityLabel={t('Delete server copy', 'Xóa bản trên máy chủ')} onPress={() => { setOpen(false); setDeleting(ref.requestId); }} />
          : <Button onPress={() => { setOpen(false); setDeleting(ref.requestId); }}>{t('Delete server copy', 'Xóa bản trên máy chủ')}</Button>)}
      </View>
      {inlineHistory && grouped.get(ref.source?.documentId ?? ref.requestId)?.filter(other => other !== ref && !(ref.manifest.purpose === 'calendar-draft' && state === 'succeeded' && !value.deleting &&
        other.manifest.purpose === 'calendar-draft' && other.snapshot?.state === 'succeeded' && !cloudJobPresentation(other, t).deleting)).map(other => {
        const status = cloudJobPresentation(other, t);
        return <View key={other.requestId} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <View style={{ flex: 1 }}>
            {other.manifest.purpose !== 'calendar-draft' && <Text variant="bodySmall">{status.purpose}</Text>}
            <Text variant="labelSmall" style={{ color: theme.colors.onSurfaceVariant }}>{status.status}</Text>
          </View>
          {status.canReview && other.snapshot && <IconButton icon="eye-outline"
            accessibilityLabel={t('Review extracted drafts', 'Xem bản nháp lịch')}
            onPress={() => setReview({ jobId: other.snapshot!.jobId, request: Date.now(), documentId: other.source?.documentId })} />}
          {!status.deleting && <IconButton icon="delete-outline" iconColor={theme.colors.error}
            accessibilityLabel={t('Delete server copy', 'Xóa bản trên máy chủ')} onPress={() => setDeleting(other.requestId)} />}
        </View>;
      })}
      {!inlineHistory && focused === ref.requestId && <Text>{t('Opened from notification', 'Mở từ thông báo')}</Text>}
      {!!value.detail && <Text variant="bodySmall">{value.detail}</Text>}
      {value.progress !== null && <>
        <ProgressBar progress={value.progress} accessibilityLabel={t('Processing progress', 'Tiến độ xử lý')}
          accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.floor(value.progress * 100) }} />
        <Text>{Math.floor(value.progress * 100)}%</Text>
      </>}
      </>}
    </View>;
  });
  const content = (items: CloudReference[]) => <>
    {stale && (!compact || !refs.length) && <Text accessibilityRole="alert" variant="bodySmall" style={{ color: theme.colors.onSurfaceVariant }}>
      {compact ? t('Could not load history.', 'Chưa tải được lịch sử.') : t('Showing the last saved status.', 'Đang hiển thị trạng thái đã lưu.')}
    </Text>}
    {loading && (!compact || !refs.length) && (items.length
      ? <ProgressBar indeterminate accessibilityRole="progressbar" accessibilityLabel={t('Checking status', 'Đang kiểm tra trạng thái')} />
      : <ListLoading label={t('Checking status', 'Đang kiểm tra trạng thái')} />)}
    {!loading && !stale && !refs.length && <ClayEmptyState compact kind="documents"
      title={t('No processing requests yet.', 'Chưa có yêu cầu xử lý.')} />}
    {rows(items)}
  </>;
  const historyTitle = t('Processing history', 'Lịch sử xử lý');
  const summary = stale && !refs.length ? t('Status unavailable', 'Chưa cập nhật')
    : loading && !refs.length ? t('Checking status', 'Đang kiểm tra trạng thái')
    : t(`${refs.length} requests`, `${refs.length} yêu cầu`);
  const deleteDialog = <KeyboardSafeDialog visible={!!deleting} busy={false} onClose={() => setDeleting(null)} actions={<>
      <Button onPress={() => setDeleting(null)}>{t('Cancel', 'Hủy')}</Button>
      <Button onPress={() => { const id = deleting; setDeleting(null); if (id) void runtime.remove(id).then(result => {
        if (features.isCurrent()) feedback.show(result?.state === 'deleted' ? t('Server copy deleted.', 'Đã xóa bản trên máy chủ.') : t('Waiting for the server to confirm deletion.', 'Đang chờ máy chủ xác nhận xóa.'), 'info');
      }).catch(() => { if (features.isCurrent()) feedback.show(t('Deletion request saved. Waiting for server confirmation.', 'Đã lưu yêu cầu xóa. Đang chờ máy chủ xác nhận.'), 'info'); })
        .finally(() => { void refresh(); }); }}>{t('Delete', 'Xóa')}</Button>
    </>}><Text variant="titleLarge">{t('Delete the server copy?', 'Xóa bản trên máy chủ?')}</Text>
      <Text>{t('This does not delete your local documents or calendar events.', 'Không xóa tài liệu trên máy hoặc sự kiện lịch của bạn.')}</Text>
    </KeyboardSafeDialog>;
  if (inlineHistory) return <View style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Text accessibilityRole="header" variant="titleMedium" style={{ flex: 1, color: theme.colors.primary }}>{t('Files on this device', 'Tệp trên máy')}</Text>
      {manualRefreshing
        ? <View style={{ width: 48, height: 48 }} />
        : <IconButton icon="refresh" style={{ margin: 0, width: 48, height: 48 }}
          accessibilityLabel={t('Refresh status', 'Làm mới trạng thái')} disabled={loading}
          onPress={() => { void refreshManually(); }} />}
    </View>
    {manualRefreshing ? <ListLoading label={t('Refreshing history', 'Đang làm mới lịch sử')} /> : <>
      {stale && !historyRefs.length && !hasCompleted && <Text accessibilityRole="alert">{t('Could not load files.', 'Chưa tải được danh sách tệp.')}</Text>}
      {loading && !historyRefs.length && !hasCompleted && <ListLoading label={t('Loading files', 'Đang tải danh sách tệp')} />}
      {rows(fullList.slice(0, limit))}
      {fullList.length > limit && <Button onPress={() => setLimit(value => value + pageSize)}>{t('Show more', 'Xem thêm')}</Button>}
      {renderCompleted?.(represented)}
      {!loading && !stale && !historyRefs.length && !hasCompleted && <DocumentsEmpty />}
    </>}
    {review && <CalendarJobResult key={review.jobId} jobId={review.jobId} action={api} reviewRequest={review.request}
      onUseDocument={review.documentId && openDocument ? () => {
        openDocument(review.documentId!, 'use');
        setReview(null);
      } : undefined}
      onDismiss={() => setReview(null)} onHandoff={() => setReview(null)} />}
    {deleteDialog}
  </View>;
  return <View style={compact ? undefined : { gap: 12, padding: 16 }}>
    <View accessibilityElementsHidden={open || !!deleting} importantForAccessibility={open || deleting ? 'no-hide-descendants' : 'auto'} style={{ gap: 12 }}>
    {compact ? <Pressable accessibilityRole="button" accessibilityLabel={historyTitle}
      accessibilityHint={summary} accessibilityState={{ expanded: open }}
      onPress={() => { setLimit(pageSize); setExpandedId(null); setOpen(true); }}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 56, paddingHorizontal: 14,
        paddingVertical: 10, borderRadius: 16, backgroundColor: pressed ? theme.colors.surfaceVariant : theme.colors.surface,
        borderWidth: 1, borderColor: theme.colors.outlineVariant })}>
      <Icon source="history" size={22} color={theme.colors.primary} />
      <Text variant="titleSmall" style={{ flex: 1 }}>{historyTitle}</Text>
      <Text variant="bodySmall" style={{ flexShrink: 1, color: theme.colors.onSurfaceVariant }}>{summary}</Text>
      <Icon source="chevron-right" size={20} color={theme.colors.onSurfaceVariant} />
    </Pressable> : <>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text variant="titleMedium">{t('Cloud requests', 'Tác vụ cloud')}</Text>
      <Button disabled={loading} onPress={() => { void refresh(true); }}>{t('Refresh status', 'Làm mới trạng thái')}</Button>
    </View>
    {available === false && <Text variant="bodySmall">{t('Could not check the processing service.', 'Chưa kiểm tra được dịch vụ xử lý.')}</Text>}
    {content(refs.slice(0, 2))}
    {!!refs.length && <Button mode="outlined" onPress={() => { setLimit(20); setOpen(true); }}>{t('View all requests', 'Xem tất cả tác vụ')} ({refs.length})</Button>}
    </>}
    </View>
    <Modal visible={open} onRequestClose={() => review ? setReview(null) : setOpen(false)}>
      <SafeAreaView style={{ flex: 1, backgroundColor: theme.colors.background }} accessibilityViewIsModal>
        <View style={{ flex: 1 }} accessibilityElementsHidden={!!review}
          importantForAccessibility={review ? 'no-hide-descendants' : 'auto'}>
        <BackHeader title={historyTitle} label={t('Back', 'Quay lại')} onBack={() => setOpen(false)} safeTop={false}
          trailing={manualRefreshing
            ? <DocumentProcessingIndicator compact label={t('Refreshing history', 'Đang làm mới lịch sử')} />
            : <IconButton icon="refresh" style={{ margin: 0, width: 48, height: 48 }}
            accessibilityLabel={t('Refresh status', 'Làm mới trạng thái')} disabled={loading} onPress={() => { void (compact ? refreshManually() : refresh(true)); }} />} />
        <ScrollView contentContainerStyle={{ padding: 16, gap: 12, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
          {content(fullList.slice(0, limit))}
          {refs.length > limit && <Button onPress={() => setLimit(value => value + pageSize)}>{t('Show more', 'Xem thêm')}</Button>}
        </ScrollView>
        </View>
        {compact && review && <CalendarJobResult key={review.jobId} jobId={review.jobId} action={api}
          reviewRequest={review.request} inline onDismiss={() => setReview(null)}
          onHandoff={() => { setReview(null); setOpen(false); }} />}
      </SafeAreaView>
    </Modal>
    {!compact && review && <CalendarJobResult key={review.jobId} jobId={review.jobId} action={api} reviewRequest={review.request} />}
    {deleteDialog}
  </View>;
}
