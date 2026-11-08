import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { ActivityIndicator, Button, IconButton, ProgressBar, Text, useTheme } from 'react-native-paper';
import { fetch as expoFetch } from 'expo/fetch';
import { File } from 'expo-file-system';
import { digestStringAsync, CryptoDigestAlgorithm } from 'expo-crypto';
import { useAuth } from '../features/auth/context/AuthProvider';
import { createCloudJobApi, type CloudFetch } from '../features/document-jobs/cloud-job-api';
import { CloudJobRuntime, type CloudReference } from '../features/document-jobs/cloud-job-runtime';
import { usePreferences } from '../shared/preferences/PreferencesProvider';
import { useFeedback } from '../shared/feedback/FeedbackProvider';
import { KeyboardSafeDialog } from '../shared/components/KeyboardSafeDialog';
import type { LocalFeatures } from './local-feature-runtime';
import { localFeatures } from './local-storage';
import { CalendarJobResult } from './CalendarJobResult';
import { cloudUploadBytes } from './cloud-upload-input';
import { usePushTarget } from '../features/notifications/PushTargetProvider';
import { cloudJobPresentation, newestCloudJobs, pendingCloudJob } from './cloud-job-presentation';
import { findPushedJob } from '../features/notifications/services/push-open';

/** Status-only until real processors are registered. No automatic upload, fake job or AI invocation. */
export function CloudJobsPanel({ features, shared }: { features: LocalFeatures; shared?: { api: ReturnType<typeof createCloudJobApi>; runtime: CloudJobRuntime } }) {
  const { manager } = useAuth(), { t } = usePreferences(), feedback = useFeedback();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [refs, setRefs] = useState<CloudReference[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [open, setOpen] = useState(false), [limit, setLimit] = useState(20);
  const [loading, setLoading] = useState(true), [stale, setStale] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const [review, setReview] = useState<{ jobId: string; request: number } | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const mounted = useRef(true), reading = useRef(false), pollOffset = useRef(0);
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
      const candidates = force ? list.slice(0, open ? limit : 2) : list.filter(pendingCloudJob);
      const offset = candidates.length ? pollOffset.current % candidates.length : 0;
      const batch = force ? candidates : [...candidates.slice(offset), ...candidates.slice(0, offset)].slice(0, 20);
      if (!force) pollOffset.current = offset + batch.length;
      for (const ref of batch) {
        try { await runtime.refresh(ref, force); } catch { failed = true; }
        if (!mounted.current || !features.isCurrent() || AppState.currentState !== 'active') return;
      }
      if (mounted.current && features.isCurrent()) {
        setRefs(newestCloudJobs(await runtime.list()));
        if (batch.length) setStale(failed);
      }
    } catch { if (mounted.current && features.isCurrent()) setStale(true); }
    finally { reading.current = false; if (mounted.current && features.isCurrent()) setLoading(false); }
  }, [runtime, features, open, limit]);
  useEffect(() => {
    mounted.current = true;
    void api.capabilities().then(value => { if (mounted.current && features.isCurrent()) setAvailable(value.available); })
      .catch(() => { if (mounted.current && features.isCurrent()) setAvailable(false); });
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 5000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void refresh(); });
    return () => { mounted.current = false; clearInterval(timer); sub.remove(); };
  }, [api, refresh, features]);
  const fullList = focused ? [...refs.filter(ref => ref.requestId === focused), ...refs.filter(ref => ref.requestId !== focused)] : refs;
  const visible = open ? fullList.slice(0, limit) : refs.slice(0, 2);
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
      setRefs(updated); setFocused(ref.requestId); setLimit(20);
      setOpen(true);
    })().catch(() => undefined).finally(() => push.done(target.seq));
    return () => { alive = false; };
  }, [push.target?.seq, runtime, features]);
  const rows = (items: CloudReference[]) => items.map(ref => {
    const value = cloudJobPresentation(ref, t);
    const color = value.tone === 'error' ? theme.colors.error : theme.colors.primary;
    return <View key={ref.requestId} style={{ gap: 8, padding: 14, borderRadius: 16,
      backgroundColor: theme.colors.surfaceVariant, borderWidth: focused === ref.requestId ? 2 : 0, borderColor: theme.colors.primary }}>
      <Text variant="titleSmall">{value.purpose}</Text>
      <Text numberOfLines={2}>{ref.source && names[ref.source.documentId] || t('Local document', 'Tài liệu trên máy')}</Text>
      <Text accessibilityLiveRegion="polite" style={{ color }}>{value.status}</Text>
      {focused === ref.requestId && <Text>{t('Opened from notification', 'Mở từ thông báo')}</Text>}
      {!!value.detail && <Text variant="bodySmall">{value.detail}</Text>}
      {value.progress !== null && <>
        <ProgressBar progress={value.progress} accessibilityLabel={t('Processing progress', 'Tiến độ xử lý')}
          accessibilityRole="progressbar" accessibilityValue={{ min: 0, max: 100, now: Math.floor(value.progress * 100) }} />
        <Text>{Math.floor(value.progress * 100)}%</Text>
      </>}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4 }}>
        {value.canReview && <Button onPress={() => { setOpen(false); setReview({ jobId: ref.snapshot!.jobId, request: Date.now() }); }}>
          {t('Review extracted drafts', 'Xem bản nháp đã trích')}</Button>}
        {!value.deleting && <Button onPress={() => { setOpen(false); setDeleting(ref.requestId); }}>{t('Delete cloud data', 'Xóa dữ liệu cloud')}</Button>}
      </View>
    </View>;
  });
  const content = (items: CloudReference[]) => <>
    {stale && <Text accessibilityRole="alert" style={{ color: theme.colors.error }}>{t('Could not update. Showing saved status. Try refreshing.', 'Chưa cập nhật được. Đang hiển thị trạng thái đã lưu. Hãy thử làm mới.')}</Text>}
    {loading && <ActivityIndicator accessibilityLabel={t('Checking status', 'Đang kiểm tra trạng thái')} />}
    {!loading && !stale && !refs.length && <Text>{t('No cloud requests on this device yet.', 'Chưa có yêu cầu cloud trên máy này.')}</Text>}
    {rows(items)}
  </>;
  return <View style={{ gap: 12, padding: 16 }}>
    <View accessibilityElementsHidden={open || !!deleting} importantForAccessibility={open || deleting ? 'no-hide-descendants' : 'auto'} style={{ gap: 12 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text variant="titleMedium">{t('Cloud requests', 'Tác vụ cloud')}</Text>
      <Button disabled={loading} onPress={() => { void refresh(true); }}>{t('Refresh status', 'Làm mới trạng thái')}</Button>
    </View>
    {available === false && <Text variant="bodySmall">{t('Cloud availability could not be confirmed. Local processing remains available.', 'Chưa xác nhận được khả năng xử lý cloud. Bạn vẫn dùng được xử lý trên máy.')}</Text>}
    {content(refs.slice(0, 2))}
    {!!refs.length && <Button mode="outlined" onPress={() => { setLimit(20); setOpen(true); }}>{t('View all requests', 'Xem tất cả tác vụ')} ({refs.length})</Button>}
    </View>
    <KeyboardSafeDialog visible={open} busy={false} onClose={() => setOpen(false)} actions={<Button disabled={loading} onPress={() => { void refresh(true); }}>{t('Refresh status', 'Làm mới trạng thái')}</Button>}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text variant="titleLarge" style={{ flex: 1 }}>{t('Cloud requests', 'Tác vụ cloud')}</Text>
        <IconButton icon="close" accessibilityLabel={t('Close', 'Đóng')} onPress={() => setOpen(false)} />
      </View>
      {content(fullList.slice(0, limit))}
      {refs.length > limit && <Button onPress={() => setLimit(value => value + 20)}>{t('Show more', 'Xem thêm')}</Button>}
    </KeyboardSafeDialog>
    {review && <CalendarJobResult key={review.jobId} jobId={review.jobId} action={api} reviewRequest={review.request} />}
    <KeyboardSafeDialog visible={!!deleting} busy={false} onClose={() => setDeleting(null)} actions={<>
      <Button onPress={() => setDeleting(null)}>{t('Cancel', 'Hủy')}</Button>
      <Button onPress={() => { const id = deleting; setDeleting(null); if (id) void runtime.remove(id).then(result => {
        if (features.isCurrent()) feedback.show(result?.state === 'deleted' ? t('Cloud data deleted.', 'Đã xóa dữ liệu cloud.') : t('Deletion is pending server confirmation.', 'Đang chờ server xác nhận xóa.'), 'info');
      }).catch(() => { if (features.isCurrent()) feedback.show(t('Deletion saved locally; server confirmation is pending.', 'Đã lưu yêu cầu xóa trên máy; đang chờ server xác nhận.'), 'info'); })
        .finally(() => { void refresh(); }); }}>{t('Delete', 'Xóa')}</Button>
    </>}><Text variant="titleLarge">{t('Delete cloud data?', 'Xóa dữ liệu cloud?')}</Text>
      <Text>{t('This does not delete your local documents or calendar events.', 'Không xóa tài liệu trên máy hoặc sự kiện lịch của bạn.')}</Text>
    </KeyboardSafeDialog>
  </View>;
}
