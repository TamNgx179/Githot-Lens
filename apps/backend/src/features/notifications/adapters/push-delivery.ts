export const PUSH_DELIVERY = Symbol('PUSH_DELIVERY');
export interface PushDelivery {
  /** Chuẩn bị provider trước vòng gửi; không gửi tới thiết bị ở bước này. */
  prepare(): void;
  sendJobReady(token: string, jobId: string): Promise<'sent' | 'invalid-token'>;
  /** `count` drafts came from one message; `draftId` is the first of them. Never contains event text. */
  sendZaloDraft(token: string, draftId: string, count: number): Promise<'sent' | 'invalid-token'>;
}
