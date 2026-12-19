import { applyDecorators, Controller, Get, Header } from '@nestjs/common';
import { publicPolicyPages } from '../public-policy.generated.js';

const PublicHtml = () => applyDecorators(
  Header('Content-Type', 'text/html; charset=utf-8'), Header('Cache-Control', 'no-store'),
  Header('X-Content-Type-Options', 'nosniff'), Header('Referrer-Policy', 'no-referrer'),
  Header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"),
);
/** Static public guidance only; GET never accepts credentials or deletes an account. */
@Controller('public')
export class PolicyPagesController {
  @Get('privacy') @PublicHtml() privacy() { return publicPolicyPages.privacy; }
  @Get('account-deletion') @PublicHtml() deletion() { return publicPolicyPages.deletion; }
}
