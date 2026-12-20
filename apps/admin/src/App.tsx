import { useEffect, useMemo, useState } from 'react';
import { AdminClient, ApiError, errorMessage, type AdminMe } from './api/client';
import { StatusView } from './features/releases/StatusView';
import { FlagsView } from './features/flags/FlagsView';
import { ReportsView } from './features/reports/ReportsView';
import { AuditView } from './features/audit/AuditView';
import { Icon, Modal, type IconName } from './shared/Ui';

type View = 'status' | 'flags' | 'reports' | 'audit';
const VIEWS: { key: View; label: string; icon: IconName; detail: string }[] = [
  { key: 'status', label: 'Tổng quan', icon: 'grid', detail: 'Sức khỏe & hoạt động' },
  { key: 'flags', label: 'Feature flags', icon: 'flag', detail: 'Kiểm soát tính năng' },
  { key: 'reports', label: 'Báo cáo AI', icon: 'report', detail: 'Xem xét phản hồi' },
  { key: 'audit', label: 'Nhật ký audit', icon: 'audit', detail: 'Lịch sử thay đổi' },
];
type Session = { state: 'checking' } | { state: 'login'; message?: string } | { state: 'forbidden' } | { state: 'ready'; me: AdminMe };
const hashView = () => VIEWS.find(item => '#' + item.key === location.hash)?.key ?? 'status';
export function App() {
  const client = useMemo(() => new AdminClient(), []);
  const [session, setSession] = useState<Session>({ state: 'checking' });
  const [view, setView] = useState<View>(hashView);
  useEffect(() => { history.replaceState(null, '', '#' + view); }, [view]);
  useEffect(() => { const update = () => setView(hashView()); window.addEventListener('hashchange', update); return () => window.removeEventListener('hashchange', update); }, []);
  const enter = async () => {
    try { setSession({ state: 'ready', me: await client.get<AdminMe>('/v1/admin/me') }); }
    catch (error) { setSession(error instanceof ApiError && error.status === 403 ? { state: 'forbidden' } : { state: 'login', message: error instanceof ApiError && error.status === 401 ? undefined : errorMessage(error) }); }
  };
  useEffect(() => {
    let alive = true;
    client.onSessionExpired = () => { if (alive) setSession({ state: 'login', message: 'Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.' }); };
    void client.refresh().then(ok => { if (alive) { if (ok) void enter(); else setSession({ state: 'login' }); } });
    return () => { alive = false; client.onSessionExpired = null; };
  }, [client]);
  const logout = async () => { await client.logout(); setSession({ state: 'login' }); };
  return <AdminSession session={session} client={client} view={view} onView={setView} onSignedIn={enter} onLogout={logout} />;
}

export function AdminSession({ session, client, view, onView, onSignedIn, onLogout }: {
  session: Session; client: AdminClient; view: View; onView(view: View): void; onSignedIn(): Promise<void>; onLogout(): Promise<void>;
}) {
  const [menu, setMenu] = useState(false), [logoutBusy, setLogoutBusy] = useState(false);
  const leave = async () => { if (logoutBusy) return; setLogoutBusy(true); try { await onLogout(); } finally { setLogoutBusy(false); setMenu(false); } };
  const navigation = <nav aria-label="Mục quản trị">{VIEWS.map(item => <button key={item.key} className={view === item.key ? 'nav-item active' : 'nav-item'} type="button" aria-current={view === item.key ? 'page' : undefined} onClick={() => { onView(item.key); setMenu(false); }}><Icon name={item.icon} /><span>{item.label}</span></button>)}</nav>;
  if (session.state === 'checking') return <main className="session-loading" role="status"><span className="brand-symbol"><Icon name="shield" /></span><p>Đang kiểm tra phiên…</p></main>;
  if (session.state === 'login') return <Login client={client} message={session.message} onSignedIn={onSignedIn} />;
  if (session.state === 'forbidden') return <main className="auth-card denied"><h1>Không có quyền quản trị</h1><p>Liên hệ chủ dự án để được cấp quyền.</p><button type="button" disabled={logoutBusy} onClick={() => void leave()}>Đăng xuất</button></main>;
  const { me } = session;
  return <div className="app-shell">
    <a className="skip-link" href="#admin-content">Đến nội dung</a>
    <aside className="sidebar"><div className="brand">Lens Admin</div>{navigation}</aside>
    <div className="workspace"><header className="topbar"><div className="topbar-left"><button type="button" className="icon-button secondary mobile-menu" aria-label="Mở menu quản trị" onClick={() => setMenu(true)}><Icon name="menu" /></button><span className="breadcrumb">{VIEWS.find(item => item.key === view)?.label}</span></div><div className="account"><span>{me.canWrite ? me.roles.join(', ') : 'Viewer (chỉ đọc)'}</span><button type="button" className="secondary" aria-label="Đăng xuất" disabled={logoutBusy} onClick={() => void leave()}><Icon name="logout" /><span className="logout-label">Đăng xuất</span></button></div></header>
      <main id="admin-content" tabIndex={-1} className="main-content" key={view}>
        {view === 'status' && <StatusView client={client} canWrite={me.canWrite} />}
        {view === 'flags' && <FlagsView client={client} canWrite={me.canWrite} />}
        {view === 'reports' && <ReportsView client={client} canWrite={me.canWrite} />}
        {view === 'audit' && <AuditView client={client} />}
      </main>
    </div>
    {menu && <Modal title="Điều hướng" onClose={() => setMenu(false)}>{navigation}</Modal>}
  </div>;
}

function Login({ client, message, onSignedIn }: { client: AdminClient; message?: string; onSignedIn(): Promise<void> }) {
  const [email, setEmail] = useState(''), [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState(message ?? '');
  return <main className="login-layout"><section className="login-form-wrap"><div className="auth-card"><h1>Lens Admin</h1><p className="muted">Đăng nhập tài khoản quản trị.</p><form onSubmit={async event => { event.preventDefault(); if (busy) return; setBusy(true); setError(''); try { await client.login(email, password); setPassword(''); await onSignedIn(); } catch (cause) { setError(errorMessage(cause)); } finally { setBusy(false); } }}>
      <label>Email<input type="email" autoComplete="username" placeholder="admin@example.com" value={email} onChange={event => setEmail(event.target.value)} required disabled={busy} /></label>
      <label>Mật khẩu<input type="password" autoComplete="current-password" placeholder="Nhập mật khẩu" value={password} onChange={event => setPassword(event.target.value)} required disabled={busy} /></label>
      {error && <div role="alert" className="notice danger">{error}</div>}
      <button type="submit" disabled={busy}>{busy ? 'Đang đăng nhập…' : 'Đăng nhập'}</button>
    </form></div></section></main>;
}
