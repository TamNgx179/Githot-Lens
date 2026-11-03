import { Module } from '@nestjs/common';
import { SecurityModule } from '../auth/security/security.module.js';
import { AdminReportsController, ReportsController } from './controllers/reports.controller.js';
import { ReportsService } from './services/reports.service.js';

@Module({
  imports: [SecurityModule],
  controllers: [ReportsController, AdminReportsController],
  providers: [ReportsService],
  exports: [ReportsService],
})
export class ReportsModule {}
