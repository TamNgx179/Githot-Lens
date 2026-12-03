import { useEffect, useMemo, useRef, useState } from 'react';
import { AdminClient, ApiError, errorMessage, type AdminMe } from './api/client';
import { MfaGate, StepUpDialog } from './features/mfa/MfaViews';
import { StatusView } from './features/releases/StatusView';
import { FlagsView } from './features/flags/FlagsView';
import { ReportsView } from './features/reports/ReportsView';
import { AuditView } from './features/audit/AuditView';

type View = 'status' | 'flags' | 'reports' | 'audit';
const VIEWS: [View, string][] = [['status', 'Tình trạng'], ['flags', 'Cờ tính năng'], ['reports', 'Báo cáo AI'], ['audit', 'Audit']];
type Session = { state: 'checking' } | { state: 'login'; message?: string } | { state: 'forbidden' } | { state: 'ready'; me: AdminMe };

export function App() {
  const client = useMemo(() => new AdminClient(), []);
  const [session, setSession] = useState<Session>({ state: 'checking' });
  const [view, setView] = useState<View>(() => (VIEWS.find(([key]) => '#' + key === location.hash)?.[0]) ?? 'status');
  useEffect(() => { history.replaceState(null, '', '#' + view); }, [view]);

  const enter = async () => {
    try { setSession({ state: 'ready', me: await client.get<AdminMe>('/v1/admin/me') }); }
    catch (error) {
      if (error instanceof ApiError && error.status === 403) setSession({ state: 'forbidden' });
      else setSession({ state: 'login', message: error instanceof ApiError && error.status === 401 ? undefined : errorMessage(error) });
    }
  };
  useEffect(() => { void client.refresh().then(ok => ok ? enter() : setSession({ state: 'login' })); }, []);
  const logout = async () => { await client.logout(); setSession({ state: 'login' }); };
  // Step-up: a write refused for a stale code opens the dialog; the request is retried once after verify.
  const [stepUp, setStepUp] = useState(false);
  const pending = useRef<((ok: boolean) => void) | null>(null);
  useEffect(() => {
    client.onMfaRequired = () => new Promise<boolean>(resolve => { pending.current?.(false); pending.current = resolve; setStepUp(true); });
    return () => { client.onMfaRequired = null; };
  }, [client]);
  const closeStepUp = (ok: boolean) => { setStepUp(false); pending.current?.(ok); pending.current = null; };

  if (session.state === 'checking') return <main className="center"><p>Đang kiểm tra phiên…</p></main>;
  if (session.state === 'login') return <Login client={client} message={session.message} onSignedIn={enter} />;
  if (session.state === 'forbidden') return <main className="center card">
    <h1>Không có quyền quản trị</h1>
    <p>Tài khoản này chưa được cấp vai trò viewer/operator/owner. Vai trò chỉ được cấp bởi chủ dự án trên máy chủ (không đăng ký được).</p>
    <button type="button" onClick={() => void logout()}>Đăng xuất</button>
  </main>;
  const { me } = session;
  if (me.mfa !== 'verified') return <MfaGate client={client} state={me.mfa} onVerified={enter} onLogout={() => void logout()} />;
  return <div className="shell">
    <header className="topbar">
      <strong>Lens Admin</strong>
      <nav aria-label="Mục quản trị">{VIEWS.map(([key, label]) =>
        <button key={key} type="button" className={view === key ? 'tab active' : 'tab'} aria-current={view === key ? 'page' : undefined} onClick={() => setView(key)}>{label}</button>)}</nav>
      <span className="muted small">{me.roles.join(', ')}{me.canWrite ? '' : ' · chỉ đọc'}</span>
      <button type="button" className="secondary" onClick={() => void logout()}>Đăng xuất</button>
    </header>
    {stepUp && <StepUpDialog client={client} onDone={closeStepUp} />}
    <main>
      {view === 'status' && <StatusView client={client} canWrite={me.canWrite} />}
      {view === 'flags' && <FlagsView client={client} canWrite={me.canWrite} />}
      {view === 'reports' && <ReportsView client={client} canWrite={me.canWrite} />}
      {view === 'audit' && <AuditView client={client} />}
    </main>
  </div>;
}

function Login({ client, message, onSignedIn }: { client: AdminClient; message?: string; onSignedIn(): Promise<void> }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(message ?? '');
  return <main className="center card">
    <h1>Lens Admin</h1>
    <p className="muted">Đăng nhập bằng tài khoản Lens đã được cấp vai trò quản trị.</p>
    <form onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError('');
      try { await client.login(email, password); setPassword(''); await onSignedIn(); }
      catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); }
    }}>
      <label>Email<input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy} /></label>
      <label>Mật khẩu<input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required disabled={busy} /></label>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
    </form>
  </main>;
}
