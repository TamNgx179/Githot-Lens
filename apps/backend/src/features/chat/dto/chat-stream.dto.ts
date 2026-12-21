import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDefined, IsIn, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';
import { CHAT_LIMITS } from '../chat.contract.js';

const ID = /^[A-Za-z0-9_-]{8,80}$/;

export class ChatRagSelectionDto {
  @IsString() @Matches(ID) documentId!: string;
  @IsInt() @Min(1) @Max(1_000_000) version!: number;
}

export class ChatConsentDto {
  /** Client consent record for exactly this prompt (and document, when `rag` is present). */
  @IsString() @Matches(ID) id!: string;
  /** Disclosure text version the user accepted; recorded for evidence, never interpreted as a grant. */
  @IsString() @Matches(/^[a-z0-9.-]{1,32}$/) disclosureVersion!: string;
  /** Legacy clients omit this. Only the server selects the configured provider. */
  @ValidateIf((_dto, value) => value !== undefined)
  @IsString() @Matches(/^[a-z0-9_-]{1,32}$/) providerId?: string;
  /**
   * `demo`: synthetic/public fixture text. `private`: anything else. Private content is refused
   * for providers outside CHAT_PRIVATE_DATA_PROVIDERS even with consent (E-68).
   */
  @IsIn(['demo', 'private']) dataClass!: 'demo' | 'private';
}

export class ChatHistoryMessageDto {
  @IsIn(['user', 'assistant']) role!: 'user' | 'assistant';
  @IsString() @MinLength(1) @MaxLength(CHAT_LIMITS.historyChars) text!: string;
}

export class ChatStreamDto {
  @IsString() @Matches(ID) requestId!: string;
  @IsString() @Matches(ID) conversationId!: string;
  @IsString() @MinLength(1) @MaxLength(CHAT_LIMITS.promptChars) prompt!: string;
  @IsDefined() @IsObject() @ValidateNested() @Type(() => ChatConsentDto) consent!: ChatConsentDto;
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ChatRagSelectionDto) rag?: ChatRagSelectionDto;
  @ValidateIf((_dto, value) => value !== undefined)
  @IsArray() @ArrayMaxSize(CHAT_LIMITS.historyMessages)
  @ValidateNested({ each: true }) @Type(() => ChatHistoryMessageDto) history?: ChatHistoryMessageDto[];
}
