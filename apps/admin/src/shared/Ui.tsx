import { useEffect, useId, useRef, type ReactNode } from 'react';
export type IconName = 'grid' | 'flag' | 'report' | 'audit' | 'logout' | 'menu' | 'close' | 'refresh' | 'search' | 'pulse' | 'clock' | 'calendar' | 'arrow' | 'check' | 'shield';
const paths: Record<IconName, ReactNode> = {
  grid: <><rect x="3" y="3" width="7" height="7" rx="1.5" /><rect x="14" y="3" width="7" height="7" rx="1.5" /><rect x="3" y="14" width="7" height="7" rx="1.5" /><rect x="14" y="14" width="7" height="7" rx="1.5" /></>,
  flag: <><path d="M4 22V3" /><path d="M4 4c5-4 11 4 16 0v12c-5 4-11-4-16 0" /></>,
  report: <><path d="M4 4h16v12H9l-5 4V4Z" /><path d="M12 7v4m0 2v.2" /></>,
  audit: <path d="M8 3h8l4 4v14H4V3h4Zm7 0v5h5M8 12h8m-8 4h6" />,
  logout: <path d="M9 4H4v16h5m6-12 4 4-4 4m-6-4h11" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />, close: <path d="m6 6 12 12M6 18 18 6" />,
  refresh: <><path d="M21 12a9 9 0 1 1-9-9 9.75 9.75 0 0 1 6.74 2.74L21 8" /><path d="M21 3v5h-5" /></>,
  search: <><circle cx="10" cy="10" r="6" /><path d="m15 15 6 6" /></>,
  pulse: <path d="M2 12h5l3-8 4 16 3-8h5" />, clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M7 3v4m10-4v4M3 11h18m-13 4h2m4 0h2" /></>,
  arrow: <path d="M5 12h14m-5-5 5 5-5 5" />, check: <path d="m5 12 4 4L19 6" />,
  shield: <><path d="m12 3 8 3v6c0 5-8 9-8 9s-8-4-8-9V6l8-3Z" /><path d="m8 12 3 3 5-6" /></>,
};
export function Icon({ name }: { name: IconName }) { return <svg className="app-icon" aria-hidden="true" focusable="false" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">{paths[name]}</svg>; }
export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: 'ok' | 'danger' | 'warn' | 'neutral' }) { return <span className={`badge ${tone}`}>{children}</span>; }
export function PageHeading({ title, description, actions }: { title: string; description?: string; actions?: ReactNode }) { return <div className="page-heading"><div><h1>{title}</h1>{description && <p>{description}</p>}</div>{actions && <div className="toolbar">{actions}</div>}</div>; }
export function Empty({ title, description, action }: { title: string; description: string; icon?: IconName; action?: ReactNode }) { return <div className="empty-state"><h3>{title}</h3>{description && <p>{description}</p>}{action}</div>; }
export function ErrorNotice({ children, retry }: { children: ReactNode; retry?: () => void }) { return <div className="notice danger" role="alert"><div>{children}</div>{retry && <button className="secondary compact" type="button" onClick={retry}><Icon name="refresh" />Thử lại</button>}</div>; }
export function Loading() { return <div className="loading-state" role="status"><span className="loading-line" /><span className="loading-line short" />Đang tải dữ liệu…</div>; }
export function Modal({ title, children, onClose, busy = false }: { title: string; children: ReactNode; onClose(): void; busy?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null), id = useId();
  useEffect(() => {
    const dialog = ref.current, previous = document.activeElement;
    dialog?.showModal();
    dialog?.querySelector<HTMLElement>('textarea, input:not([type="checkbox"])')?.focus({ preventScroll: true });
    return () => { dialog?.close(); if (previous instanceof HTMLElement && previous.isConnected) previous.focus({ preventScroll: true }); };
  }, []);
  return <dialog ref={ref} aria-labelledby={id} className="modal" onCancel={event => { event.preventDefault(); if (!busy) onClose(); }} onClick={event => { if (event.target === event.currentTarget && !busy) onClose(); }}>
    <div className="modal-body"><div className="modal-heading"><h2 id={id}>{title}</h2><button className="icon-button secondary" aria-label="Đóng" type="button" disabled={busy} onClick={onClose}><Icon name="close" /></button></div>{children}</div>
  </dialog>;
}
