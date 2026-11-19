import { Module } from '@nestjs/common';
import { AccountCleanupService } from './account-cleanup.service.js';

@Module({ providers: [AccountCleanupService], exports: [AccountCleanupService] })
export class AccountCleanupModule {}
