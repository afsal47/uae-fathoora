import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';
import { HmacReplayService } from './hmac-replay.service';
import { RateLimitService } from './rate-limit.service';
import { SecretsCryptoService } from './secrets-crypto.service';

const HMAC_WINDOW_MS = 5 * 60 * 1000;
const INGEST_LIMIT = 120;
const INGEST_WINDOW_MS = 60_000;

@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly secrets: SecretsCryptoService,
    private readonly rateLimit: RateLimitService,
    private readonly hmacReplay: HmacReplayService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const response = http.getResponse<Response>();

    const apiKey = this.extractHeader(request, 'x-api-key');
    const signature = this.extractHeader(request, 'x-signature');
    const timestamp = this.extractHeader(request, 'x-timestamp');

    if (!apiKey) {
      throw new UnauthorizedException('Missing x-api-key header.');
    }

    const rateKey = `invoice-api:${apiKey.slice(0, 24)}`;
    const limited = this.rateLimit.hit(rateKey, INGEST_LIMIT, INGEST_WINDOW_MS);
    if (!limited.allowed) {
      response.setHeader('Retry-After', String(limited.retryAfterSec));
      throw new HttpException(
        'Rate limit exceeded for this API key.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const integration = await this.prisma.integration.findFirst({
      where: { apiKey, isActive: true },
      include: { tenant: true },
    });

    if (!integration || !integration.tenant.isActive) {
      throw new UnauthorizedException('Invalid API key or inactive tenant.');
    }

    const hmacRequired =
      this.config.get<string>('HMAC_REQUIRED') !== 'false' &&
      integration.authType.toUpperCase().includes('HMAC');

    if (hmacRequired) {
      if (!signature || !timestamp) {
        throw new UnauthorizedException(
          'HMAC required: provide x-signature and x-timestamp headers.',
        );
      }
    }

    let apiSecretPlain: string;
    try {
      apiSecretPlain =
        this.secrets.decrypt(integration.apiSecret) ??
        integration.apiSecret ??
        '';
    } catch {
      throw new UnauthorizedException(
        'Invalid API credentials (secret cannot be decrypted). Regenerate keys in Hub admin.',
      );
    }

    if (hmacRequired && signature && timestamp) {
      this.verifyHmac(
        apiKey,
        apiSecretPlain,
        timestamp,
        request.body,
        signature,
      );
    }

    // Never attach the decrypted secret onto the request object (logging / dumps).
    (request as any).tenant = integration.tenant;
    (request as any).integration = {
      id: integration.id,
      tenantId: integration.tenantId,
      code: integration.code,
      name: integration.name,
      authType: integration.authType,
      legalEntityId: integration.legalEntityId,
      isActive: integration.isActive,
      createdAt: integration.createdAt,
      updatedAt: integration.updatedAt,
    };

    return true;
  }

  private extractHeader(request: Request, name: string): string | undefined {
    const value = request.headers[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }

  private verifyHmac(
    apiKey: string,
    secret: string,
    timestamp: string,
    body: unknown,
    signature: string,
  ) {
    const ts = Number(timestamp);
    if (!Number.isFinite(ts)) {
      throw new UnauthorizedException(
        'Request timestamp is too old or invalid.',
      );
    }

    const now = Date.now();
    const age = now - ts;
    // Reject stale and excessively future-dated timestamps (clock skew allowance 60s).
    if (age > HMAC_WINDOW_MS || age < -60_000) {
      throw new UnauthorizedException(
        'Request timestamp is too old or invalid.',
      );
    }

    const payload = `${timestamp}.${JSON.stringify(body ?? {})}`;
    const expected = createHmac('sha256', secret).update(payload).digest('hex');

    const sigBuffer = Buffer.from(signature, 'hex');
    const expBuffer = Buffer.from(expected, 'hex');

    if (
      sigBuffer.length !== expBuffer.length ||
      !timingSafeEqual(sigBuffer, expBuffer)
    ) {
      throw new UnauthorizedException('Invalid HMAC signature.');
    }

    const replayKey = `${apiKey}|${timestamp}|${signature}`;
    if (!this.hmacReplay.claim(replayKey, HMAC_WINDOW_MS)) {
      throw new UnauthorizedException('Replay detected for HMAC signature.');
    }
  }
}
