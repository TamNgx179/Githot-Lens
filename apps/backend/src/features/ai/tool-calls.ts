import { AiProviderError } from './ai-provider.error.js';
import type { AiProviderId, AiToolDefinition, AiToolValueSchema } from './ai.types.js';

/** E-17: at most 5 tool proposals per response; anything beyond is rejected, not truncated. */
export const MAX_TOOL_CALLS_PER_RESPONSE = 5;
const MAX_ARGUMENT_BYTES = 16 * 1024;
const TOOL_NAME = /^[a-z][a-z0-9_]{0,63}$/;

/** Rejects tool definitions that providers would accept but Lens could not validate later. */
export function assertToolDefinitions(tools: AiToolDefinition[] = []): void {
  const names = new Set<string>();
  for (const tool of tools) {
    if (!TOOL_NAME.test(tool.name) || names.has(tool.name)) throw new Error(`INVALID_TOOL_DEFINITION:${tool.name}`);
    names.add(tool.name);
    if (tool.parameters.type !== 'object') throw new Error(`INVALID_TOOL_DEFINITION:${tool.name}`);
    for (const key of tool.parameters.required ?? []) {
      if (!(key in tool.parameters.properties)) throw new Error(`INVALID_TOOL_DEFINITION:${tool.name}`);
    }
  }
}

/**
 * Validates one proposed call against the request allowlist. Unknown tool, unknown/missing
 * field or wrong type is INVALID_OUTPUT: the caller drops the proposal, it never executes.
 */
export function validateToolCall(
  provider: AiProviderId,
  tools: AiToolDefinition[] | undefined,
  name: string,
  rawArguments: unknown,
): Record<string, unknown> {
  const tool = tools?.find((t) => t.name === name);
  if (!tool) throw invalid(provider, 'Tool not in allowlist.');
  let args = rawArguments;
  if (typeof args === 'string') {
    if (Buffer.byteLength(args) > MAX_ARGUMENT_BYTES) throw invalid(provider, 'Tool arguments too large.');
    try { args = args.trim() === '' ? {} : JSON.parse(args); } catch { throw invalid(provider, 'Tool arguments are not JSON.'); }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw invalid(provider, 'Tool arguments must be an object.');
  const record = tool.normalizeArguments ? tool.normalizeArguments(args as Record<string, unknown>) : args as Record<string, unknown>;
  validateObject(provider, tool.parameters, record);
  return record;
}

function validateObject(provider: AiProviderId, schema: Pick<AiToolValueSchema, 'properties' | 'required'>, record: Record<string, unknown>): void {
  const { properties = {}, required = [] } = schema;
  for (const key of Object.keys(record)) if (!(key in properties)) throw invalid(provider, 'Unexpected tool argument.');
  for (const key of required) if (record[key] === undefined || record[key] === null) throw invalid(provider, 'Missing tool argument.');
  for (const [key, spec] of Object.entries(properties)) {
    const value = record[key];
    if (value !== undefined) validateValue(provider, spec, value);
  }
}

function validateValue(provider: AiProviderId, spec: AiToolValueSchema, value: unknown): void {
  const ok = spec.type === 'integer' ? Number.isInteger(value)
    : spec.type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : spec.type === 'array' ? Array.isArray(value)
    : spec.type === 'object' ? !!value && typeof value === 'object' && !Array.isArray(value)
    : typeof value === spec.type;
  if (!ok) throw invalid(provider, 'Tool argument has wrong type.');
  if (spec.enum && !spec.enum.includes(value as string)) throw invalid(provider, 'Tool argument not in enum.');
  if (spec.maxLength !== undefined && typeof value === 'string' && value.length > spec.maxLength) throw invalid(provider, 'Tool argument too long.');
  if (spec.type === 'object') validateObject(provider, spec, value as Record<string, unknown>);
  if (spec.type === 'array' && spec.items) for (const item of value as unknown[]) validateValue(provider, spec.items, item);
}

function invalid(provider: AiProviderId, message: string) {
  return new AiProviderError('INVALID_OUTPUT', provider, message);
}
