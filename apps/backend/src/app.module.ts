import { Module } from '@nestjs/common';
import { AuthModule } from './features/auth/auth.module.js';
import { UsersModule } from './features/users/users.module.js';
import { RbacModule } from './features/rbac/rbac.module.js';
import { HealthModule } from './features/health/health.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { ConfigurationModule } from './infrastructure/config/configuration.module.js';
import { AuthIndexesService } from './infrastructure/database/auth-indexes.service.js';
import { NotificationsModule } from './features/notifications/notifications.module.js';
import { CalendarModule } from './features/calendar/calendar.module.js';
import { DocumentJobsModule } from './features/document-jobs/document-jobs.module.js';
import { ChatModule } from './features/chat/chat.module.js';
import { CloudJobsModule } from './features/document-jobs/cloud-jobs.module.js';
@Module({ imports: [ConfigurationModule, DatabaseModule, AuthModule, UsersModule, RbacModule, HealthModule, NotificationsModule, CalendarModule, DocumentJobsModule, CloudJobsModule, ChatModule], providers: [AuthIndexesService] })
export class AppModule {}
