import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { INVOICE_QUEUE_NAME } from '../invoices/invoice.constants';
import { INVOICE_DLQ_NAME } from './queue.constants';
import { QueueService } from './queue.service';

@Global()
@Module({
  imports: [ConfigModule],
  providers: [
    {
      provide: 'INVOICE_QUEUE_NAME',
      useValue: INVOICE_QUEUE_NAME,
    },
    {
      provide: 'INVOICE_DLQ_NAME',
      useValue: INVOICE_DLQ_NAME,
    },
    QueueService,
  ],
  exports: [QueueService],
})
export class QueueModule {}
