import type { AiToolDefinition } from '../ai/ai.types.js';
import type { RagRetrieval } from '../rag/rag.types.js';

/**
 * Consumer-side ports. Chat depends on these shapes only; Phát binds the retriever from rag-core
 * and Tâm/Phát register tool definitions. Chat never builds indexes or executes tools.
 */
export const CHAT_RAG_RETRIEVER = Symbol('CHAT_RAG_RETRIEVER');
export const CHAT_TOOLS = Symbol('CHAT_TOOLS');

export interface ChatRagQuery {
  ownerId: string;
  documentId: string;
  version: number;
  question: string;
}

/**
 * Must scope strictly by owner/document/version and reject expired, deleted or model-mismatched
 * indexes by throwing RagError (NOT_FOUND/EXPIRED/MODEL_MISMATCH/INVALID_QUERY).
 */
export interface ChatRagRetriever {
  retrieve(query: ChatRagQuery, signal: AbortSignal): Promise<RagRetrieval>;
}

/** Read-only list of tool definitions offered to the model for ordinary chat. */
export type ChatToolRegistry = readonly AiToolDefinition[];
