import { Module } from '@nestjs/common';
import { AdminOpsModule } from '../admin-ops/admin-ops.module';
import { AspModule } from '../asp/asp.module';
import { AdminQueueController } from '../queue/admin-queue.controller';
import { QueueRecoveryService } from '../queue/queue-recovery.service';
import { QueueModule } from '../queue/queue.module';
import { AspStatusSyncService } from './asp-status-sync.service';
import { InvoiceProcessingService } from './invoice-processing.service';
import { AdminInvoicesController } from './admin-invoices.controller';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';

@Module({
  imports: [QueueModule, AspModule, AdminOpsModule],
  controllers: [
    InvoicesController,
    AdminInvoicesController,
    AdminQueueController,
  ],
  providers: [
    InvoicesService,
    InvoiceProcessingService,
    AspStatusSyncService,
    QueueRecoveryService,
  ],
})
export class InvoicesModule {}
