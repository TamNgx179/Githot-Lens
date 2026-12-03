import { useState } from 'react';
import { errorMessage, type AdminClient, type MfaSetup, type MfaState } from '../../api/client';

/** Groups the base32 key in fours so it can be typed into an authenticator app without mistakes. */
export const groupKey = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');
export const normalizeCode = (value: string) => value.replace(/\D/g, '').slice(0, 6);

function CodeForm({ busy, error, submitLabel, onSubmit }: { busy: boolean; error: string; submitLabel: string; onSubmit(code: string): void }) {
  const [code, setCode] = useState('');
  return <form onSubmit={event => { event.preventDefault(); if (code.length === 6) onSubmit(code); }}>
    <label>Mã 6 số trong ứng dụng xác thực
      <input value={code} onChange={event => setCode(normalizeCode(event.target.value))} inputMode="numeric" autoComplete="one-time-code"
        pattern="\d{6}" maxLength={6} required disabled={busy} autoFocus aria-describedby={error ? 'mfa-error' : undefined} />
    </label>
    {error && <p id="mfa-error" role="alert" className="error">{error}</p>}
    <button type="submit" disabled={busy || code.length !== 6}>{busy ? 'Đang kiểm tra…' : submitLabel}</button>
  </form>;
}

/** Full-screen gate shown until the session is verified: enrollment (first time) or code entry. */
export function MfaGate({ client, state, onVerified, onLogout }: { client: AdminClient; state: Exclude<MfaState, 'verified'>; onVerified(): Promise<void>; onLogout(): void }) {
  const [setup, setSetup] = useState<MfaSetup | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  const run = async (action: () => Promise<unknown>) => {
    setBusy(true); setError('');
    try { await action(); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
  };
  const footer = <button type="button" className="secondary" onClick={onLogout}>Đăng xuất</button>;
  if (state === 'required') return <main className="center card">
    <h1>Xác thực hai bước</h1>
    <p className="muted">Mỗi phiên đăng nhập quản trị cần mã từ ứng dụng xác thực. Mất thiết bị: nhờ chủ dự án reset trên máy chủ.</p>
    <CodeForm busy={busy} error={error} submitLabel="Xác nhận" onSubmit={code => void run(async () => { await client.post('/v1/admin/mfa/verify', { code }); await onVerified(); })} />
    {footer}
  </main>;
  return <main className="center card">
    <h1>Bật xác thực hai bước</h1>
    <p className="muted">Trang quản trị bắt buộc MFA. Dùng Google Authenticator, Microsoft Authenticator, Aegis hoặc ứng dụng TOTP tương tự.</p>
    {!setup
      ? <>
        {error && <p role="alert" className="error">{error}</p>}
        <button type="button" disabled={busy} onClick={() => void run(async () => setSetup(await client.post<MfaSetup>('/v1/admin/mfa/setup', {})))}>
          {busy ? 'Đang tạo khóa…' : 'Tạo khóa'}</button>
      </>
      : <>
        <ol className="steps">
          <li>Trong ứng dụng xác thực chọn <strong>Nhập khóa thiết lập</strong> (loại: theo thời gian) và nhập khóa:
            <p className="mono key" aria-label="Khóa thiết lập">{groupKey(setup.secret)}</p>
            Trên điện thoại có thể <a href={setup.otpauthUri}>mở thẳng ứng dụng xác thực</a>.</li>
          <li>Nhập mã 6 số đang hiện trong vòng {Math.round(setup.expiresInSeconds / 60)} phút.</li>
        </ol>
        <p className="small muted">Khóa chỉ hiện một lần và không được lưu ở trình duyệt. Không chụp màn hình gửi qua chat.</p>
        <CodeForm busy={busy} error={error} submitLabel="Bật MFA" onSubmit={code => void run(async () => { await client.post('/v1/admin/mfa/enable', { code }); setSetup(null); await onVerified(); })} />
      </>}
    {footer}
  </main>;
}

/** Modal for step-up before a sensitive write (flag change, triage, provider resume). */
export function StepUpDialog({ client, onDone }: { client: AdminClient; onDone(ok: boolean): void }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  return <div className="overlay" onKeyDown={event => { if (event.key === 'Escape' && !busy) onDone(false); }}>
    <div className="card dialog" role="dialog" aria-modal="true" aria-labelledby="step-up-title">
      <h2 id="step-up-title">Xác nhận thao tác nhạy cảm</h2>
      <p className="muted">Thay đổi cấu hình cần mã xác thực nhập trong 15 phút gần nhất.</p>
      <CodeForm busy={busy} error={error} submitLabel="Xác nhận và tiếp tục" onSubmit={code => {
        setBusy(true); setError('');
        client.post('/v1/admin/mfa/verify', { code }).then(() => onDone(true), cause => { setError(errorMessage(cause)); setBusy(false); });
      }} />
      <button type="button" className="secondary" disabled={busy} onClick={() => onDone(false)}>Hủy</button>
    </div>
  </div>;
}
