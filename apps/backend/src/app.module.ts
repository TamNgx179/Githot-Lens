import { Module } from '@nestjs/common';
import { AuthModule } from './features/auth/auth.module.js';
import { UsersModule } from './features/users/users.module.js';
import { RbacModule } from './features/rbac/rbac.module.js';
import { HealthModule } from './features/health/health.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { ConfigurationModule } from './infrastructure/config/configuration.module.js';
import { AuthIndexesService } from './infrastructure/database/auth-indexes.service.js';
import { NotificationsModule } from './features/notifications/notifications.module.js';
import { JobReadyPushModule } from './features/notifications/job-ready-push.dispatcher.js';
import { CalendarModule } from './features/calendar/calendar.module.js';
import { DocumentJobsModule } from './features/document-jobs/document-jobs.module.js';
import { CloudJobsModule } from './features/document-jobs/cloud-jobs.module.js';
import { RagModule } from './features/rag/rag.module.js';
import { PlatformAdminModule } from './features/platform-admin/platform-admin.module.js';
import { FeatureFlagsModule } from './features/feature-flags/feature-flags.module.js';
import { ReportsModule } from './features/reports/reports.module.js';
import { FeatureIntegrationModule } from './feature-integration.module.js';
import { AppReleaseModule } from './features/app-release/app-release.module.js';
import { ZaloBotModule } from './features/zalo-bot/zalo-bot.module.js';
@Module({ imports: [ConfigurationModule, DatabaseModule, AuthModule, UsersModule, RbacModule, HealthModule, AppReleaseModule, PlatformAdminModule, FeatureFlagsModule,
  NotificationsModule, JobReadyPushModule, ReportsModule, CalendarModule, DocumentJobsModule, CloudJobsModule, RagModule, FeatureIntegrationModule.register(), ZaloBotModule], providers: [AuthIndexesService] })
export class AppModule {}
