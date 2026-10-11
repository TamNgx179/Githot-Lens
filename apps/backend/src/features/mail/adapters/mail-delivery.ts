/** Cổng gửi mail: nghiệp vụ không phụ thuộc kiểu dữ liệu của Nodemailer. */
export const MAIL_DELIVERY = Symbol('MAIL_DELIVERY');
export interface MailMessage {
  from: string;
  to: string;
  subject: string;
  text: string;
}
export interface MailDelivery {
  send(message: MailMessage): Promise<void>;
}
