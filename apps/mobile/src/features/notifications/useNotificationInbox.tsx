import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import { AppState, View, ScrollView, Pressable, RefreshControl } from 'react-native';
import { Badge, Icon, IconButton, Text, useTheme } from 'react-native-paper';
import { createHttpClient } from '../../shared/api/http-client';
import { useAuth } from '../auth/context/AuthProvider';
import { usePreferences } from '../../shared/preferences/PreferencesProvider';
import { Button } from '../../shared/components/DepthControls';
import { ClayIllustration } from '../../shared/components/ClayIllustration';
import { ListLoading } from '../../shared/components/ListLoading';
import { surfaceDepth } from '../../shared/components/surface-depth';

type Item = { id: string; jobId: string; createdAt: string; read: boolean };
/** A Zalo draft that still waits in Calendar; the server sends these only with the first page. */
type Draft = { draftId: string; count: number; confirmed: boolean; createdAt: string; read: boolean };
type Page = { items: Item[]; unread: number; next: string | null; zalo?: Draft[] };
const baseUrl = process.env.EXPO_PUBLIC_API_URL;
const call = baseUrl ? createHttpClient(baseUrl, () => new Error('INBOX_UNAVAILABLE'), 'INBOX_UNAVAILABLE') : null;

export function useNotificationInbox(openJob: (jobId: string) => void, openInbox: () => void, openDraft: (draftId: string, single: boolean) => void = () => undefined) {
  const { user, manager } = useAuth();
  const identity = user ? user.id + ":" + manager.sessionEpoch : null;
  const { t } = usePreferences();
  const { colors, dark } = useTheme();
  const owner = useRef(identity);
  owner.current = identity;
  const [page, setPage] = useState<(Page & { owner: string }) | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const sequence = useRef(0);
  const pending = useRef<string | null>(null);
  /** A push-tap read that arrived while another read was in flight; sent once that read settles. */
  const deferredPush = useRef<{ identity: string; path: string } | null>(null);
  const current = page?.owner === identity ? page : null;

  const load = useCallback(async (before?: string) => {
    if (!identity || owner.current !== identity || pending.current === identity) return;
    if (!call) { setFailed(true); return; }
    const request = ++sequence.current;
    setFailed(false);
    setBusy(true);
    try {
      const result = await manager.authorized(token => call<Page>('notifications/inbox', 'GET', undefined, token, before ? { before } : undefined));
      if (owner.current !== identity || request !== sequence.current) return;
      setPage(previous => ({ ...result, owner: identity, zalo: result.zalo ?? (before && previous?.owner === identity ? previous.zalo : undefined), items: before && previous?.owner === identity
        ? [...previous.items, ...result.items.filter(item => !previous.items.some(row => row.id === item.id))] : result.items }));
    } catch {
      if (owner.current === identity && request === sequence.current) setFailed(true);
    } finally {
      if (owner.current === identity && request === sequence.current) setBusy(false);
    }
  }, [identity, manager]);

  useEffect(() => {
    owner.current = identity;
    setPage(null);
    setBusy(false);
    setFailed(false);
    void load();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void load(); });
    return () => { sub.remove(); sequence.current++; owner.current = null; };
  }, [load]);

  const mark = async (path: string, item?: Item): Promise<void> => {
    if (!identity || !call || owner.current !== identity) return;
    if (pending.current === identity) {
      // A card tap while busy is ignored (the card is disabled), but a push tap must not be lost.
      if (!item) deferredPush.current = { identity, path };
      return;
    }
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
    } catch {
      if (owner.current === identity) setFailed(true);
    } finally {
      if (pending.current === identity) pending.current = null;
      const next = deferredPush.current;
      deferredPush.current = null;
      if (owner.current === identity) {
        setBusy(false);
        // The deferred push read reloads the page itself when it finishes.
        if (next?.identity === identity) void mark(next.path);
        else if (!item) void load();
      }
    }
  };

  /** Best effort: the draft opens either way, and a draft that is gone disappears with the reload. */
  const markDraft = (draftId: string) => {
    if (!identity || !call) return;
    setPage(previous => previous?.owner === identity ? { ...previous, zalo: previous.zalo?.map(row => row.draftId === draftId ? { ...row, read: true } : row) } : previous);
    void manager.authorized(token => call(`notifications/inbox/zalo/${encodeURIComponent(draftId)}/read`, 'POST', {}, token)).catch(() => undefined)
      .then(() => { if (owner.current === identity) void load(); });
  };

  const jobReady = t('Document result ready', 'Kết quả tài liệu đã sẵn sàng');
  const rows = [
    ...(current?.items ?? []).map(item => ({ id: item.id, createdAt: item.createdAt, read: item.read, icon: 'file-document-outline', title: jobReady,
      press: () => void mark(`notifications/inbox/${encodeURIComponent(item.id)}/read`, item) })),
    ...(current?.zalo ?? []).map(item => ({ id: `zalo-${item.draftId}`, createdAt: item.createdAt, read: item.read, icon: 'calendar-outline',
      title: item.confirmed ? t('Zalo schedule to save', 'Lịch từ Zalo cần lưu') : t('New draft from Zalo', 'Bản nháp mới từ Zalo'),
      press: () => { markDraft(item.draftId); openDraft(item.draftId, item.count === 1); } })),
  ].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const count = (current?.unread ?? 0) + (current?.zalo?.filter(item => !item.read).length ?? 0);
  const locale = t('en-US', 'vi-VN');
  const dateLabel = (value: string) => new Date(value).toLocaleDateString(locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const bell = user && <View>
    <IconButton icon="bell-outline" size={24} accessibilityLabel={count
      ? t(`Notifications, ${count} unread`, `Thông báo, ${count} chưa đọc`) : t('Notifications', 'Thông báo')}
      onPress={() => { openInbox(); void load(); }} />
    {count > 0 && <Badge accessible={false} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden
      pointerEvents="none" style={{ position: 'absolute', top: 1, right: 1 }}>{count > 99 ? '99+' : count}</Badge>}
  </View>;
  const screen = <ScrollView style={{ flex: 1, backgroundColor: colors.background }}
    refreshControl={<RefreshControl refreshing={busy && !!current} onRefresh={() => void load()}
      tintColor={colors.primary} colors={[colors.primary]} />}
    contentContainerStyle={{ flexGrow: 1, padding: 16, paddingBottom: 32, gap: 10, width: '100%', maxWidth: 720, alignSelf: 'center' }}>
    {failed && <View style={{ ...surfaceDepth(dark, 'card'), backgroundColor: colors.surface, borderRadius: 24, padding: 20, gap: 8 }}>
      {!rows.length && <View style={{ alignItems: 'center', paddingVertical: 8 }}>
        <ClayIllustration kind="notifications" size={96} />
      </View>}
      <Text accessibilityRole="alert">{t('Could not update notifications.', 'Chưa cập nhật được thông báo.')}</Text>
      <Button icon="refresh" mode="outlined" disabled={busy} onPress={() => void load()}>{t('Try again', 'Thử lại')}</Button></View>}
    {!rows.length && !failed && (busy
      ? <ListLoading label={t('Loading notifications…', 'Đang tải thông báo…')} />
      : <View style={{ flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: 16, paddingVertical: 32 }}>
        <ClayIllustration kind="notifications" size={160} />
        <Text variant="titleLarge" accessibilityLiveRegion="polite" style={{ textAlign: 'center' }}>{t('No notifications yet.', 'Chưa có thông báo.')}</Text>
        <Text variant="bodyMedium" style={{ textAlign: 'center', color: colors.onSurfaceVariant, maxWidth: 280 }}>
          {t('Document results and Zalo drafts will appear here.', 'Kết quả tài liệu và bản nháp từ Zalo sẽ hiện ở đây.')}</Text>
      </View>)}
    {!!rows.length && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 4 }}>
      <Text variant="titleSmall" style={{ flex: 1, color: colors.onSurface }}>{t('Your updates', 'Cập nhật của bạn')}</Text>
      <Text variant="labelMedium" accessibilityLiveRegion="polite" style={{ color: colors.primary,
        backgroundColor: colors.surfaceVariant, borderRadius: 12, paddingHorizontal: 10, paddingVertical: 5 }}>
        {count ? t(`${count} unread`, `${count} chưa đọc`) : t('All read', 'Đã đọc hết')}</Text>
    </View>}
      {rows.map((item, index, items) => <Fragment key={item.id}>
        {(!index || dateLabel(items[index - 1].createdAt) !== dateLabel(item.createdAt)) &&
          <Text accessibilityRole="header" variant="labelLarge" style={{ color: colors.onSurfaceVariant, paddingTop: index ? 14 : 8, paddingBottom: 2 }}>
            {dateLabel(item.createdAt)}</Text>}
        <Pressable accessibilityRole="button" disabled={busy}
        accessibilityState={{ disabled: busy }}
        accessibilityLabel={`${item.title}, ${item.read ? t('read', 'đã đọc') : t('unread', 'chưa đọc')}`}
        onPress={item.press}
        style={({ pressed }) => ({ ...surfaceDepth(dark, pressed ? 'field' : 'card'),
          minHeight: 76, padding: 12, borderRadius: 16, flexDirection: 'row', alignItems: 'center', gap: 12,
          opacity: pressed ? .85 : 1, backgroundColor: item.read ? colors.surface : '#334155' })}>
        <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ ...surfaceDepth(dark, 'control'), width: 36, height: 36, borderRadius: 12,
          backgroundColor: item.read ? colors.surfaceVariant : colors.primaryContainer, alignItems: 'center', justifyContent: 'center' }}>
          <Icon source={item.icon} size={20} color={item.read ? colors.onSurfaceVariant : colors.primary} />
        </View>
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="titleSmall" style={{ fontWeight: item.read ? '400' : '700', color: item.read ? colors.onSurface : '#FFFFFF' }}>{item.title}</Text>
          <Text variant="bodySmall" style={{ color: item.read ? colors.onSurfaceVariant : '#E2E8F0' }}>{new Date(item.createdAt).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' })}</Text>
        </View>
        {!item.read && <View accessible={false} importantForAccessibility="no-hide-descendants" style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: '#FFDBB8' }} />}
        <Icon source="chevron-right" size={18} color={item.read ? colors.onSurfaceVariant : '#E2E8F0'} />
      </Pressable></Fragment>)}
      {current?.next && <Button mode="outlined" disabled={busy} onPress={() => void load(current.next!)}>{t('Load more', 'Xem thêm')}</Button>}
  </ScrollView>;
  return { bell, screen, refresh: load, markDraft, markPush: (jobId: string) => mark(`notifications/inbox/jobs/${encodeURIComponent(jobId)}/read`) };
}
