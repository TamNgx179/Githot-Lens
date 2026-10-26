import type { PushState } from './push-controller';

type Translate = (english: string, vietnamese: string) => string;

/** User-facing note after a toggle; `on`/`off` need none because the switch itself shows it. */
export function pushStateMessage(state: PushState, t: Translate): string | null {
  switch (state) {
    case 'denied': return t('Notifications stay off. You can allow them next time you turn this on.', 'Thông báo vẫn tắt. Bạn có thể cho phép ở lần bật sau.');
    case 'blocked': return t('Notifications are blocked. Enable them in Android Settings.', 'Thông báo đang bị chặn. Bật lại trong cài đặt Android.');
    case 'unconfigured': return t('Notifications are not available on the server yet. Results still appear in the app.', 'Máy chủ chưa hỗ trợ thông báo. Kết quả vẫn hiện trong ứng dụng.');
    case 'unsupported': return t('Notifications need the Android app.', 'Thông báo cần ứng dụng Android.');
    default: return null;
  }
}
