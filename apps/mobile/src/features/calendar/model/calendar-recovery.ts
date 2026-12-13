import type { CalendarOperation } from '../services/calendar-api';
import type { CreateBatch } from './device-create-batch';

export function operationRecovery(operation: Pick<CalendarOperation, 'state' | 'error' | 'retryAt'>) {
  const code = operation.error || '';
  const state = operation.state === 'done' ? 'done' : operation.state === 'cancelled' ? 'cancelled' :
    operation.state === 'failed' ? 'failed' : /PERMISSION|RECONNECT|OFFLINE_GRANT/.test(code) ? 'permission' :
    operation.state === 'paused' ? 'paused' : 'waiting';
  const retryAt = Date.parse(operation.retryAt || '');
  return { state, action: state === 'permission' ? 'reconnect' : ['done', 'failed', 'cancelled'].includes(state) ? null : 'check',
    retryAt: Number.isFinite(retryAt) ? retryAt : null } as const;
}

export function batchRecovery(batch: CreateBatch | null | undefined) {
  const children = batch?.children || [];
  const saved = children.filter(child => child.state === 'done').length;
  const unsent = children.some(child => child.state === 'pending' || child.state === 'failed');
  const uncertain = children.some(child => child.state === 'unknown' || child.state === 'sending');
  return { total: children.length, saved, action: unsent ? 'continue' : uncertain ? 'check' : null } as const;
}
