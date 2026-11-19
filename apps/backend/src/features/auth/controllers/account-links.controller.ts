import { Controller, Get, Header } from '@nestjs/common';
import { Configuration } from '../../../infrastructure/config/configuration.module.js';

/** Public approved links only. No account information, mutation, or invented fallback URL. */
@Controller('auth')
export class AccountLinksController {
  constructor(private readonly config: Configuration) {}
  @Get('account-links') @Header('Cache-Control', 'no-store')
  links() { return { privacyUrl: this.config.publicPrivacyUrl || null, deletionUrl: this.config.publicDeletionUrl || null }; }
}
