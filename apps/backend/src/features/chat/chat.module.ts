import { Module } from '@nestjs/common';
import { AiModule } from '../ai/ai.module.js';
import { SecurityModule } from '../auth/security/security.module.js';
import { AccessTokenGuard } from '../rbac/guards/access-token.guard.js';
import { ChatAdmission } from './chat-admission.js';
import { CHAT_CONFIG, readChatConfig } from './chat.config.js';
import { ChatController } from './chat.controller.js';
import { ChatService } from './chat.service.js';

/**
 * Chat API (owner: Thanh). Root wiring into AppModule is Tâm's; CHAT_RAG_RETRIEVER (Phát) and
 * CHAT_TOOLS (tool owners) are optional providers bound by their owners. Without a retriever,
 * RAG requests fail closed with RAG_UNAVAILABLE; without tools, chat offers none.
 */
@Module({
  imports: [AiModule, SecurityModule],
  controllers: [ChatController],
  providers: [
    { provide: CHAT_CONFIG, useFactory: () => readChatConfig() },
    { provide: ChatAdmission, useFactory: () => new ChatAdmission() },
    AccessTokenGuard,
    ChatService,
  ],
  exports: [ChatAdmission],
})
export class ChatModule {}
