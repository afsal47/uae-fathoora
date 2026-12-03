import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { AdminAuditService } from './admin-audit.service';
import { AdminCompaniesService } from './admin-companies.service';
import { AdminOpsController } from './admin-ops.controller';
import { AdminSubmissionsService } from './admin-submissions.service';

@Module({
  imports: [AuthModule],
  controllers: [AdminOpsController],
  providers: [
    AdminAuditService,
    AdminCompaniesService,
    AdminSubmissionsService,
  ],
  exports: [AdminAuditService],
})
export class AdminOpsModule {}
