import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, ScrollView, Pressable } from 'react-native';
import { Badge, IconButton, Text, useTheme } from 'react-native-paper';
import { createHttpClient } from '../../shared/api/http-client';
import { useAuth } from '../auth/context/AuthProvider';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { Button } from '../../shared/components/DepthControls';

type Item = { id: string; jobId: string; createdAt: string; read: boolean };
type Page = { items: Item[]; unread: number; next: string | null };
const baseUrl = process.env.EXPO_PUBLIC_API_URL;
const call = baseUrl ? createHttpClient(baseUrl, () => new Error('INBOX_UNAVAILABLE'), 'INBOX_UNAVAILABLE') : null;

export function useNotificationInbox(openJob: (jobId: string) => void, openInbox: () => void) {
  const { user, manager } = useAuth();
  const identity = user ? user.id + ":" + manager.sessionEpoch : null;
  const { t } = usePreferences();
  const { colors } = useTheme();
  const owner = useRef(identity);
  owner.current = identity;
  const [page, setPage] = useState<(Page & { owner: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const pending = useRef<string | null>(null);
  const current = page?.owner === identity ? page : null;

  const load = useCallback(async (before?: string) => {
    if (!identity || !call || owner.current !== identity) return;
    const request = ++sequence.current;
    setFailed(false);
    setBusy(true);
    try {
      const result = await manager.authorized(token => call<Page>('notifications/inbox', 'GET', undefined, token, before ? { before } : undefined));
      if (owner.current !== identity || request !== sequence.current) return;
      setPage(previous => ({ ...result, owner: identity, items: before && previous?.owner === identity
        ? [...previous.items, ...result.items.filter(item => !previous.items.some(row => row.id === item.id))] : result.items }));
    } catch {
      if (owner.current === identity && request === sequence.current) setFailed(true);
    } finally {
      if (owner.current === identity && request === sequence.current) setBusy(false);
    }
  }, [identity, manager]);

  useEffect(() => {
    setPage(null);
    setBusy(false);
    setFailed(false);
    void load();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { sub.remove(); sequence.current++; };
  }, [load]);

  const mark = async (path: string, item?: Item) => {
    if (!identity || !call || owner.current !== identity || pending.current === identity) return;
    if (item?.read) { openJob(item.jobId); return; }
    pending.current = identity;
    sequence.current++;
    setBusy(true);
    setFailed(false);
    try {
      const result = await manager.authorized(token => call<{ unread: number }>(path, 'POST', {}, token));
      if (owner.current !== identity) return;
      sequence.current++;
      setPage(previous => previous?.owner === identity ? { ...previous, unread: result.unread,
        items: previous.items.map(row => row.id === item?.id ? { ...row, read: true } : row) } : previous);
      if (item) { openJob(item.jobId); }
      else await load();
    } catch {
      if (owner.current === identity) setFailed(true);
    } finally {
      if (pending.current === identity) pending.current = null;
      if (owner.current === identity) setBusy(false);
    }
  };

  const count = current?.unread ?? 0;
  const bell = user && <View>
    <IconButton icon="bell-outline" size={24} accessibilityLabel={count
      ? t(`Notifications, ${count} unread`, `Thông báo, ${count} chưa đọc`) : t('Notifications', 'Thông báo')}
      onPress={() => { openInbox(); void load(); }} />
    {count > 0 && <Badge accessible={false} pointerEvents="none" style={{ position: 'absolute', top: 1, right: 1 }}>{count > 99 ? '99+' : count}</Badge>}
  </View>;
  const screen = <ScrollView style={{ flex: 1, backgroundColor: colors.background }}
    contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 8, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
    {failed && <View><Text accessibilityLiveRegion="polite">{t('Could not update notifications.', 'Chưa cập nhật được thông báo.')}</Text>
      <Button onPress={() => void load()}>{t('Try again', 'Thử lại')}</Button></View>}
    {!current?.items.length && !failed && <Text accessibilityLiveRegion="polite">{busy
      ? t('Loading notifications…', 'Đang tải thông báo…') : t('No notifications yet.', 'Chưa có thông báo.')}</Text>}
      {current?.items.map(item => <Pressable key={item.id} accessibilityRole="button" disabled={busy}
        accessibilityLabel={item.read ? t('Document result ready, read', 'Kết quả tài liệu đã sẵn sàng, đã đọc')
          : t('Document result ready, unread', 'Kết quả tài liệu đã sẵn sàng, chưa đọc')}
        onPress={() => void mark(`notifications/inbox/${encodeURIComponent(item.id)}/read`, item)}
        style={{ minHeight: 56, padding: 12, marginBottom: 4, borderRadius: 12,
          backgroundColor: item.read ? colors.surface : colors.secondaryContainer }}>
        <Text style={{ fontWeight: item.read ? '400' : '700' }}>{t('Document result ready', 'Kết quả tài liệu đã sẵn sàng')}</Text>
        <Text variant="bodySmall">{new Date(item.createdAt).toLocaleString()}</Text>
      </Pressable>)}
      {current?.next && <Button disabled={busy} onPress={() => void load(current.next!)}>{t('Load more', 'Xem thêm')}</Button>}
  </ScrollView>;
  return { bell, screen, refresh: load, markPush: (jobId: string) => mark(`notifications/inbox/jobs/${encodeURIComponent(jobId)}/read`) };
}
