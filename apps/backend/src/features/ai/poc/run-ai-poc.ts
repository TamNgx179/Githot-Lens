/**
 * POC runner (AC-27): sends synthetic questions through the configured provider and prints
 * timing per question. Run after `npm run api:build`:
 *   node --env-file=apps/backend/.env apps/backend/dist/src/features/ai/poc/run-ai-poc.js
 * Only synthetic text is sent; output never includes credentials.
 */
import { randomUUID } from 'node:crypto';
import { AiProviderError } from '../ai-provider.error.js';
import { readAiConfig } from '../ai.config.js';
import { createAiProvider } from '../ai.module.js';
import { AiGateway } from '../ai-gateway.service.js';
import { ProviderGate } from '../provider-gate.js';
import type { AiToolDefinition } from '../ai.types.js';

const QUESTIONS = [
  'Giải thích ngắn gọn React Native là gì trong 2 câu.',
  'Tóm tắt: "Họp nhóm đồ án lúc 9h sáng thứ Hai tại phòng B2-301, mang laptop."',
  'Liệt kê 3 lưu ý khi đặt lịch họp cho nhóm 4 người.',
];

const DRAFT_TOOL: AiToolDefinition = {
  name: 'propose_calendar_draft',
  description: 'Đề xuất bản nháp sự kiện lịch; người dùng phải xác nhận trước khi lưu.',
  parameters: {
    type: 'object',
    properties: {
      title: { type: 'string', maxLength: 200 },
      startLocal: { type: 'string', description: 'YYYY-MM-DDTHH:mm theo giờ địa phương' },
      timeZone: { type: 'string' },
    },
    required: ['title', 'startLocal', 'timeZone'],
  },
};

async function main() {
  const config = readAiConfig();
  const provider = createAiProvider(config);
  const gateway = new AiGateway(provider, config, new ProviderGate());
  const questions = process.argv.slice(2).length ? process.argv.slice(2) : QUESTIONS;
  console.log(`provider=${provider.id} model=${provider.model}`);
  const cases = [
    ...questions.map((q) => ({ question: q, tools: undefined as AiToolDefinition[] | undefined })),
    { question: 'Tạo bản nháp lịch: họp nhóm 9h sáng 19/10/2026 giờ Việt Nam, tiêu đề "Họp đồ án".', tools: [DRAFT_TOOL] },
  ];
  for (const [i, c] of cases.entries()) {
    const started = Date.now();
    let firstAt: number | undefined;
    let chars = 0;
    const tools: string[] = [];
    try {
      for await (const event of gateway.stream({
        requestId: randomUUID(),
        instructions: 'Bạn là trợ lý Githot Lens. Trả lời tiếng Việt, ngắn gọn. Chỉ đề xuất lịch qua tool, không tự lưu.',
        messages: [{ role: 'user', text: c.question }],
        tools: c.tools,
      }, AbortSignal.timeout(120_000))) {
        firstAt ??= Date.now();
        if (event.type === 'delta') chars += event.text.length;
        if (event.type === 'tool_call') tools.push(`${event.name}(${JSON.stringify(event.arguments)})`);
        if (event.type === 'complete') {
          console.log(`#${i + 1} ok first=${firstAt - started}ms total=${Date.now() - started}ms chars=${chars} finish=${event.finishReason}` +
            ` tokens=${event.usage?.inputTokens ?? '?'}/${event.usage?.outputTokens ?? '?'}${tools.length ? ` tools=${tools.join(';')}` : ''}`);
        }
      }
    } catch (error) {
      const e = error instanceof AiProviderError ? `${error.code}${error.retryAfterMs ? ` retryAfter=${error.retryAfterMs}ms` : ''}` : 'UNEXPECTED';
      console.log(`#${i + 1} error=${e} after=${Date.now() - started}ms`);
      if (error instanceof AiProviderError && ['AUTH_REQUIRED', 'NOT_CONFIGURED', 'QUOTA_EXHAUSTED', 'NOT_ELIGIBLE'].includes(error.code)) break;
    }
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'POC failed');
  process.exitCode = 1;
});
