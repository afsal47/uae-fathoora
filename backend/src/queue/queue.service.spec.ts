import { ConfigService } from '@nestjs/config';
import { QueueService } from './queue.service';

describe('QueueService', () => {
  function createConfig(values: Record<string, string | undefined>) {
    return {
      get: jest.fn((key: string) => values[key]),
    } as unknown as ConfigService;
  }

  it('uses inline mode when QUEUE_MODE=inline', async () => {
    const service = new QueueService(
      createConfig({ QUEUE_MODE: 'inline' }),
      'invoice-submission',
    );

    expect(service.mode).toBe('inline');
    expect(service.jobIdForInvoice(42)).toBe('invoice-42');
    expect(service.dlqJobIdForInvoice(42)).toBe('dlq-invoice-42');

    const health = await service.getHealth();
    expect(health.mode).toBe('inline');
    expect(health.counts.permanentlyFailed).toBe(0);
    expect(health.config.attempts).toBeGreaterThanOrEqual(1);
    expect(health.notes.length).toBeGreaterThan(0);

    await service.onModuleDestroy();
  });

  it('exposes production-oriented defaults for attempts/backoff/timeout', () => {
    const service = new QueueService(
      createConfig({
        QUEUE_MODE: 'inline',
        QUEUE_ATTEMPTS: '7',
        QUEUE_BACKOFF_MS: '15000',
        QUEUE_JOB_TIMEOUT_MS: '90000',
        QUEUE_LOCK_DURATION_MS: '120000',
        QUEUE_CONCURRENCY: '3',
      }),
      'invoice-submission',
    );

    expect(service.attempts).toBe(7);
    expect(service.backoffMs).toBe(15_000);
    expect(service.jobTimeoutMs).toBe(90_000);
    expect(service.lockDurationMs).toBe(120_000);
    expect(service.concurrency).toBe(3);
  });

  it('refuses silent inline fallback in production without Redis', () => {
    expect(
      () =>
        new QueueService(
          createConfig({
            NODE_ENV: 'production',
            QUEUE_MODE: 'bullmq',
          }),
          'invoice-submission',
        ),
    ).toThrow(/REDIS_URL or REDIS_HOST/);
  });

  it('runs inline processor for enqueue when mode is inline', async () => {
    const service = new QueueService(
      createConfig({ QUEUE_MODE: 'inline' }),
      'invoice-submission',
    );
    const processor = jest.fn().mockResolvedValue(undefined);
    service.setInlineProcessor(processor);

    const result = await service.enqueueInvoiceSubmission({
      invoiceId: 9,
      tenantId: 't1',
    });

    expect(result).toEqual({
      enqueued: true,
      deduplicated: false,
      jobId: 'invoice-9',
      mode: 'inline',
    });

    await new Promise((resolve) => setImmediate(resolve));
    expect(processor).toHaveBeenCalledWith({
      invoiceId: 9,
      tenantId: 't1',
    });
  });

  it('listJobs returns empty in inline mode', async () => {
    const service = new QueueService(
      createConfig({ QUEUE_MODE: 'inline' }),
      'invoice-submission',
    );
    await expect(service.listJobs('failed')).resolves.toEqual([]);
    await expect(service.listJobs('permanently_failed')).resolves.toEqual([]);
  });
});
