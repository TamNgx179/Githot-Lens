import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createCalendarAction } from '../index';
import { unavailableCloudJobAction } from '../../document-jobs';
it('keeps the handoff review-only and the unimplemented document transport explicitly unavailable', async () => {
  const openReview = jest.fn();
  await createCalendarAction({ currentSession: () => 'owner/session', openReview }).openDraft({ version: 1, requestId: 'ec178889-53c2-4d51-b2e1-38a5a5556789', draft: { title: 'From chat', date: '2026-10-17', start: '09:00', end: '10:00' } });
  expect(openReview).toHaveBeenCalledWith(expect.objectContaining({ requiresConfirmation: true }));
  expect(unavailableCloudJobAction.mode).toBe('unavailable'); await expect(unavailableCloudJobAction.create({})).rejects.toMatchObject({ code: 'JOB_UNAVAILABLE' });
});
it('mounts the session runtime for real local Chat/Documents without claiming cloud processors are ready', () => {
  const navigation = readFileSync(resolve(__dirname, '../../../app/navigation/MainNavigator.tsx'), 'utf8');
  expect(navigation).toContain('<Tabs.Screen name="Chat" component={IntegratedChatScreen} />');
  expect(navigation).toContain('<Tabs.Screen name="Documents" component={IntegratedDocumentsScreen} />');
  expect(navigation).toContain('<FeatureRuntimeProvider>');
  expect(navigation).not.toContain('component={FeatureScreen}');
});
