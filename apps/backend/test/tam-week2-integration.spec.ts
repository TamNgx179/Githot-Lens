import 'reflect-metadata';
import { describe, it, expect } from '@jest/globals';
import { ChatService } from '../src/features/chat/chat.service.js';
import { ChatAdmission } from '../src/features/chat/chat-admission.js';
import { AiGateway } from '../src/features/ai/ai-gateway.service.js';
import { AiBudget, DEFAULT_BUDGET } from '../src/features/ai/ai-budget.js';
import { FakeAiAdapter } from '../src/features/ai/adapters/fake.adapter.js';
import { readAiRuntimeConfig, DEFAULT_TIMEOUTS, type AiConfig } from '../src/features/ai/ai.config.js';
import { createAiProvider } from '../src/features/ai/ai.module.js';
import { ProviderGate } from '../src/features/ai/provider-gate.js';
import { Role } from '../src/features/rbac/enums/role.enum.js';

describe('root Chat safety integration', () => {
  const principal = { userId: 'trusted-owner', sessionId: 'session', roles: [Role.User], authVersion: 1 };
  const dto = { requestId: 'synthetic-request', conversationId: 'conversation', prompt: 'Public synthetic demo', consent: { id: 'consent', disclosureVersion: 'chat-v1', dataClass: 'demo' as const } };
  it('passes server identity to the actual AI budget rather than skipping per-user admission', async () => {
    const config = { provider: 'fake', timeouts: DEFAULT_TIMEOUTS, budget: DEFAULT_BUDGET } as AiConfig;
    const budget = new AiBudget({ ...DEFAULT_BUDGET, userCallsPerDay: 1 });
    const gateway = new AiGateway(new FakeAiAdapter(), config, new ProviderGate(), budget);
    const service = new ChatService(gateway, new ChatAdmission(), { privateDataProviders: [] });
    const first = await service.open(principal, dto, new AbortController().signal);
    const events = []; for await (const event of first.events()) events.push(event);
    expect(events.at(-1)?.type).toBe('complete');
    const second = await service.open(principal, { ...dto, requestId: 'synthetic-second' }, new AbortController().signal);
    const rejected = []; for await (const event of second.events()) rejected.push(event);
    expect(rejected.at(-1)).toMatchObject({ type: 'error', code: 'BUDGET_EXCEEDED' });
  });
  it('keeps the app usable with unconfigured AI but refuses sending without provider traffic', async () => {
    const config = readAiRuntimeConfig({ NODE_ENV: 'test' });
    expect(config.enabled).toBe(false);
    const gateway = new AiGateway(createAiProvider(config), config, new ProviderGate());
    const service = new ChatService(gateway, new ChatAdmission(), { privateDataProviders: [] });
    expect(service.capabilities()).toMatchObject({ available: false });
    await expect(service.open(principal, dto, new AbortController().signal)).rejects.toMatchObject({ response: { code: 'PROVIDER_NOT_CONFIGURED' } });
  });
  it('does not pretend Codex enforces a hard output-token cap', async () => {
    const config = { provider: 'codex', timeouts: DEFAULT_TIMEOUTS, budget: DEFAULT_BUDGET } as AiConfig;
    const gateway = new AiGateway({ id: 'codex', model: 'synthetic', async *stream() { throw new Error('must not call'); } }, config, new ProviderGate());
    const service = new ChatService(gateway, new ChatAdmission(), { privateDataProviders: ['codex'] });
    expect(service.capabilities()).toMatchObject({ available: false, hardOutputTokenCap: false });
    await expect(service.open(principal, dto, new AbortController().signal)).rejects.toMatchObject({ response: { code: 'PROVIDER_CAPABILITY_UNAVAILABLE' } });
  });
});
