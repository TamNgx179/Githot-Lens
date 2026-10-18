export interface Feedback { message: string; kind: 'success' | 'error' | 'info' }

/** Owned by the app root, not a screen that disappears after logout. */
export class FeedbackStore {
  private value: Feedback | null = null;
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  getSnapshot = () => this.value;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  show = (message: string, kind: Feedback['kind'] = 'success') => {
    clearTimeout(this.timer);
    this.value = { message, kind };
    this.listeners.forEach(listener => listener());
    this.timer = setTimeout(this.dismiss, kind === 'error' ? 7000 : 5000);
  };
  dismiss = () => {
    clearTimeout(this.timer); this.timer = undefined;
    this.value = null; this.listeners.forEach(listener => listener());
  };
  dispose = () => { clearTimeout(this.timer); this.timer = undefined; this.listeners.clear(); };
}
