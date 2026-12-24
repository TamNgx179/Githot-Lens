export const PUSH_DELIVERY = Symbol('PUSH_DELIVERY');
/** Missing for apps that do not send their language yet. */
export type PushLanguage = 'en' | 'vi';
export interface PushDelivery {
  /** Chuẩn bị provider trước vòng gửi; không gửi tới thiết bị ở bước này. */
  prepare(): void;
  sendJobReady(token: string, jobId: string, language?: PushLanguage): Promise<'sent' | 'invalid-token'>;
  /** `count` drafts came from one message; `draftId` is the first of them. `confirmed`: only saving on the phone is left. Never contains event text. */
  sendZaloDraft(token: string, draftId: string, count: number, confirmed: boolean, language?: PushLanguage): Promise<'sent' | 'invalid-token'>;
}
