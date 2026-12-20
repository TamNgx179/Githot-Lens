import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { AdminSession } from './App';
import { AdminClient } from './api/client';
import { RateLimitPanel } from './features/releases/StatusView';
import { FlagsView } from './features/flags/FlagsView';

const props = { client: new AdminClient(), view: 'status' as const, onView: vi.fn(), onSignedIn: async () => {}, onLogout: async () => {} };
describe('admin session views', () => {
  it.each(['viewer', 'operator', 'owner'])('opens %s dashboard without any MFA fields in /me', role => {
    const html = renderToStaticMarkup(createElement(AdminSession, { ...props, session: {
      state: 'ready', me: { userId: 'synthetic-admin', roles: [role], canWrite: role !== 'viewer' },
    } }));
    expect(html).toContain('Mục quản trị');
    expect(html).toContain('Tình trạng hệ thống');
    expect(html).toContain('Đăng xuất');
    expect(html.includes('(chỉ đọc)')).toBe(role === 'viewer');
    expect(html).not.toMatch(/Authenticator|Xác thực hai bước|Mã 6 số|one-time-code|role="dialog"/);
    expect(html).not.toMatch(/Tự cập nhật 15 giây|LENS WORKSPACE|Quyền vận hành|class="kpi-icon"/);
  });
  it('keeps password login labels and visible error, without enrollment', () => {
    const html = renderToStaticMarkup(createElement(AdminSession, { ...props, session: { state: 'login', message: 'Không kết nối được máy chủ.' } }));
    expect(html).toContain('Email<input');
    expect(html).toContain('Mật khẩu<input');
    expect(html).toContain('autoComplete="current-password"');
    expect(html).toContain('role="alert"');
    expect(html).not.toContain('Mục quản trị');
  });
  it('never shows management content while checking or forbidden', () => {
    for (const state of ['checking', 'forbidden'] as const) {
      const html = renderToStaticMarkup(createElement(AdminSession, { ...props, session: { state } }));
      expect(html).not.toContain('Mục quản trị');
      expect(html).toContain(state === 'checking' ? 'Đang kiểm tra phiên' : 'Không có quyền quản trị');
    }
  });
  it('distinguishes unavailable, unconfigured, healthy zero and unknown quota reset', () => {
    const missing = renderToStaticMarkup(createElement(RateLimitPanel, { value: undefined }));
    expect(missing).toContain('Chưa có số liệu'); expect(missing).not.toContain('Còn budget dự án');
    const disabled = renderToStaticMarkup(createElement(RateLimitPanel, { value: { configured: false, ok: false } }));
    expect(disabled).toContain('Chưa cấu hình');
    const limited = renderToStaticMarkup(createElement(RateLimitPanel, { value: { configured: true, ok: true, used: 0, blocked: true, quotaPaused: true, retryAt: null, policy: { projectPerMinute: 120, connectionPerMinute: 30 } } }));
    expect(limited).toContain('Chưa rõ thời điểm mở lại'); expect(limited).not.toContain('Invalid Date');
    expect(limited).not.toContain('Lỗi giới hạn đã ghi nhận');
  });
  it('keeps flags focused on the list without redundant count and permission summaries', () => {
    const html = renderToStaticMarkup(createElement(FlagsView, { client: props.client, canWrite: true }));
    expect(html).toContain('Tìm tính năng');
    expect(html).not.toMatch(/Cờ đang bật|Có quyền chỉnh sửa|summary-strip/);
  });
});
