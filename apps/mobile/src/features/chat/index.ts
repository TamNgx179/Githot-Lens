export { ChatScreen, type ChatScreenProps } from './screens/ChatScreen';
export { ChatDocumentsScreen, type ChatDocumentsScreenProps } from './screens/ChatDocumentsScreen';
export { ChatService, type ChatServiceOptions } from './services/chat-service';
export { ChatQueueRunner, type ChatQueueRunnerOptions, type QueueResult } from './services/chat-queue-runner';
export { ChatRequestGate, CHAT_LIMITS } from './services/chat-policy';
export { CALENDAR_DRAFT_TOOL, calendarDraftInput, createToolProposalReviewer, ToolProposalError } from './services/tool-proposal-review';
export { ChatSqliteStore, CHAT_SCHEMA_V1 } from './storage/chat-sqlite-store';
export { createChatHttpTransport, ChatHttpError, type ChatHttpTransportOptions, type StreamingFetch } from './api/chat.api';
export { createExpoChatTransport } from './api/expo-chat-transport';
export type {
  ChatConsent, ChatComposerDraft, ChatRagSelection, ChatSession, ChatSourceRef, ChatStore, ChatToolProposal, ChatTransport,
  ChatTransportInput, ChatTurn, Conversation, ConversationSummary, ChatStreamEvent,
} from './types/chat.types';
