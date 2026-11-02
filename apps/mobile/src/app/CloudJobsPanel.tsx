import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, ScrollView, View } from 'react-native';
import { Button, Text, useTheme } from 'react-native-paper';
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
import { usePushTarget } from '../features/notifications/PushTargetProvider';
import { findPushedJob } from '../features/notifications/services/push-open';

/** Status-only until real processors are registered. No automatic upload, fake job or AI invocation. */
export function CloudJobsPanel({ features, shared }: { features: LocalFeatures; shared?: { api: ReturnType<typeof createCloudJobApi>; runtime: CloudJobRuntime } }) {
  const { manager } = useAuth(), { t } = usePreferences(), feedback = useFeedback();
  const [available, setAvailable] = useState<boolean | null>(null);
  const [refs, setRefs] = useState<CloudReference[]>([]);
  const [deleting, setDeleting] = useState<string | null>(null);
  // Tapped job-ready notification (Phát): focus + refetch one job this session already holds.
  const theme = useTheme(), push = usePushTarget();
  const [focused, setFocused] = useState<string | null>(null);
  const scroll = useRef<ScrollView>(null), offsets = useRef(new Map<string, number>());
  const api = useMemo(() => shared?.api ?? createCloudJobApi({ baseUrl: process.env.EXPO_PUBLIC_API_URL!, current: features.isCurrent,
    token: () => manager.authorized(async token => token), fetch: expoFetch as unknown as CloudFetch, allowHttp: __DEV__,
    sha256: text => digestStringAsync(CryptoDigestAlgorithm.SHA256, text),
    openInput: async uri => { const file = new File(uri); if (!file.exists || file.size > 25_000_000) throw new Error('JOB_INPUT_INVALID'); return file; },
  }), [features, manager, shared]);
  const runtime = useMemo(() => shared?.runtime ?? new CloudJobRuntime(api, localFeatures.references(features), features.isCurrent,
    () => AppState.currentState === 'active'), [api, features, shared]);
  useEffect(() => {
    let alive = true, reading = false;
    const refresh = async () => {
      if (reading || !alive || !features.isCurrent() || AppState.currentState !== 'active') return;
      reading = true;
      try {
        const list = await runtime.list();
        for (const ref of list) await runtime.refresh(ref).catch(() => undefined);
        if (alive && features.isCurrent()) setRefs(await runtime.list());
      } finally { reading = false; }
    };
    void api.capabilities().then(value => { if (alive && features.isCurrent()) setAvailable(value.available === true); })
      .catch(() => { if (alive && features.isCurrent()) setAvailable(false); });
    void refresh().catch(() => undefined);
    const timer = setInterval(() => { void refresh().catch(() => undefined); }, 5000);
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void refresh().catch(() => undefined); });
    return () => { alive = false; clearInterval(timer); sub.remove(); };
  }, [api, runtime, features]);
  useEffect(() => {
    const target = push.target;
    if (!target) return;
    let alive = true;
    void (async () => {
      const ref = findPushedJob(await runtime.list(), target.jobId);
      if (!alive || !features.isCurrent()) return;
      if (!ref) {
        feedback.show(t('This result is not on this device or was deleted.', 'Kết quả này không có trên máy hoặc đã bị xóa.'), 'info');
        return;
      }
      setFocused(ref.requestId);
      // Notification is only a hint: the authenticated status read decides what is shown.
      await runtime.refresh(ref).catch(() => undefined);
      if (alive && features.isCurrent()) setRefs(await runtime.list());
    })().catch(() => undefined).finally(() => push.done(target.seq));
    return () => { alive = false; };
  }, [push.target?.seq, runtime, features]);
  useEffect(() => {
    const y = focused ? offsets.current.get(focused) : undefined;
    if (y !== undefined) scroll.current?.scrollTo({ y, animated: true });
  }, [focused, refs]);
  return <ScrollView ref={scroll} style={{ maxHeight: 180 }} contentContainerStyle={{ gap: 8, padding: 16 }}>
    <Text variant="titleMedium">{t('Cloud processing', 'Xử lý cloud')}</Text>
    <Text>{available === null ? t('Checking cloud availability…', 'Đang kiểm tra cloud…') : available
      ? t('Cloud runtime is available. Upload requires separate content review and consent.', 'Hệ thống cloud sẵn sàng. Tải lên cần xem lại nội dung và đồng ý riêng.')
      : t('Cloud processors are not available yet. Local processing remains usable.', 'Chưa có bộ xử lý cloud khả dụng. Bạn vẫn dùng được xử lý local.')}</Text>
    {refs.map(ref => <View key={ref.requestId} onLayout={event => { offsets.current.set(ref.requestId, event.nativeEvent.layout.y); }}
      style={{ gap: 4, ...(focused === ref.requestId ? { borderWidth: 2, borderColor: theme.colors.primary, borderRadius: 12, padding: 8 } : {}) }}>
      {focused === ref.requestId && <Text variant="labelLarge" accessibilityLiveRegion="polite" style={{ color: theme.colors.primary }}>{t('Opened from notification', 'Mở từ thông báo')}</Text>}
      <Text>{ref.snapshot?.state ?? t('Receipt unknown — checking request ID', 'Chưa rõ đã nhận — đang tra mã yêu cầu')}
        {ref.deleteRequested ? ` · ${t('Deletion pending', 'Đang chờ xóa')}` : ''}</Text>
      {ref.snapshot?.stage && <Text>{ref.snapshot.stage}</Text>}
      {ref.snapshot?.retryAt && <Text>{t('Retry scheduled: ', 'Đã lên lịch thử lại: ')}{ref.snapshot.retryAt}</Text>}
      {!ref.deleteRequested && ref.manifest.purpose === 'calendar-draft' && ref.snapshot?.state === 'succeeded' && <CalendarJobResult jobId={ref.snapshot.jobId} action={api} />}
      <Button onPress={() => setDeleting(ref.requestId)}>{t('Delete cloud job', 'Xóa job cloud')}</Button>
    </View>)}
    <KeyboardSafeDialog visible={!!deleting} busy={false} onClose={() => setDeleting(null)} actions={<>
      <Button onPress={() => setDeleting(null)}>{t('Cancel', 'Hủy')}</Button>
      <Button onPress={() => { const id = deleting; setDeleting(null); if (id) void runtime.remove(id).then(result => {
        if (features.isCurrent()) feedback.show(result?.state === 'deleted' ? t('Cloud data deleted.', 'Đã xóa dữ liệu cloud.') : t('Deletion is pending server confirmation.', 'Đang chờ server xác nhận xóa.'), 'info');
      }).catch(() => { if (features.isCurrent()) feedback.show(t('Deletion saved locally; server confirmation is pending.', 'Đã lưu yêu cầu xóa local; đang chờ server xác nhận.'), 'info'); }); }}>{t('Delete', 'Xóa')}</Button>
    </>}><Text variant="titleLarge">{t('Delete cloud data?', 'Xóa dữ liệu cloud?')}</Text>
      <Text>{t('This does not delete your local documents or calendar events.', 'Không xóa tài liệu local hoặc sự kiện lịch của bạn.')}</Text>
    </KeyboardSafeDialog>
  </ScrollView>;
}
