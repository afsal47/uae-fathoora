import {
  Controller,
  DefaultValuePipe,
  Get,
  ParseIntPipe,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiHeader,
  ApiOperation,
  ApiQuery,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import { AdminAuthGuard } from '../auth/admin-auth.guard';
import type { QueueJobBucket } from './queue.constants';
import { QueueRecoveryService } from './queue-recovery.service';
import { QueueService } from './queue.service';

@ApiTags('Admin - Queue')
@Controller('admin/queue')
@UseGuards(AdminAuthGuard)
@ApiSecurity('admin-key')
@ApiHeader({
  name: 'x-admin-key',
  required: true,
  description: 'Admin API key',
})
export class AdminQueueController {
  constructor(
    private readonly queueService: QueueService,
    private readonly queueRecoveryService: QueueRecoveryService,
  ) {}

  @Get('health')
  @ApiOperation({
    summary:
      'Queue health: mode, Redis, counts (waiting/active/completed/failed/DLQ), recent failures',
  })
  async getHealth() {
    const health = await this.queueService.getHealth();
    return {
      ...health,
      autoRecovery: this.queueRecoveryService.getLastRun(),
    };
  }

  @Get('jobs')
  @ApiOperation({
    summary:
      'List queue jobs by bucket (waiting, active, completed, failed, delayed, permanently_failed)',
  })
  @ApiQuery({
    name: 'bucket',
    required: true,
    enum: [
      'waiting',
      'active',
      'completed',
      'failed',
      'delayed',
      'permanently_failed',
    ],
  })
  @ApiQuery({ name: 'start', required: false })
  @ApiQuery({ name: 'end', required: false })
  listJobs(
    @Query('bucket') bucket: QueueJobBucket,
    @Query('start', new DefaultValuePipe(0), ParseIntPipe) start: number,
    @Query('end', new DefaultValuePipe(49), ParseIntPipe) end: number,
  ) {
    const allowed: QueueJobBucket[] = [
      'waiting',
      'active',
      'completed',
      'failed',
      'delayed',
      'permanently_failed',
    ];
    const safeBucket = allowed.includes(bucket) ? bucket : 'failed';
    return this.queueService.listJobs(
      safeBucket,
      Math.max(0, start),
      Math.max(start, Math.min(end, start + 99)),
    );
  }

  @Post('recovery/run')
  @ApiOperation({
    summary:
      'Run one auto-recovery sweep now (reconcile unknowns, re-enqueue orphan QUEUED, unstick SUBMITTING). Does not re-pass FAILED to ASP.',
  })
  runRecovery() {
    return this.queueRecoveryService.tick();
  }
}
