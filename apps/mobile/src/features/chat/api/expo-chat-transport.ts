import { fetch as expoFetch } from 'expo/fetch';
import type { ChatTransport } from '../types/chat.types';
import { createChatHttpTransport, type StreamingFetch } from './chat.api';

/**
 * Production transport: React Native's global fetch buffers the whole body, so streaming needs
 * expo/fetch. Root (Tâm) calls this with the API base URL and the session's token getter.
 */
export function createExpoChatTransport(baseUrl: string, getAccessToken: () => Promise<string | null>): ChatTransport {
  return createChatHttpTransport({
    baseUrl,
    getAccessToken,
    fetch: expoFetch as unknown as StreamingFetch,
    allowInsecureHttp: typeof __DEV__ !== 'undefined' && __DEV__,
  });
}
