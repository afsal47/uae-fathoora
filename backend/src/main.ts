import {
  ArgumentMetadata,
  Injectable,
  Logger,
  PipeTransform,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { plainToInstance } from 'class-transformer';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';

/**
 * Converts JSON into DTO classes without rejecting IBMS field values.
 * Invoice ingestion keeps service-level validation; admin endpoints can add ValidationPipe locally.
 */
@Injectable()
class AcceptPayloadPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata) {
    const metatype = metadata.metatype;
    if (!metatype || !this.shouldTransform(metatype)) {
      return value;
    }
    return plainToInstance(
      metatype as new (...args: unknown[]) => object,
      value,
      {
        enableImplicitConversion: true,
      },
    );
  }

  private shouldTransform(metatype: Function): boolean {
    const primitives: Function[] = [String, Boolean, Number, Array, Object];
    return !primitives.includes(metatype);
  }
}

function applySecurityHeaders(
  _req: Request,
  res: Response,
  next: NextFunction,
) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader(
    'Permissions-Policy',
    'camera=(), microphone=(), geolocation=()',
  );
  res.setHeader('X-DNS-Prefetch-Control', 'off');
  if ((process.env.NODE_ENV ?? '').toLowerCase() === 'production') {
    res.setHeader(
      'Strict-Transport-Security',
      'max-age=31536000; includeSubDomains',
    );
  }
  next();
}

function resolveCorsOrigin():
  | boolean
  | string[]
  | ((
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => void) {
  const isProd = (process.env.NODE_ENV ?? '').toLowerCase() === 'production';
  const raw = process.env.CORS_ORIGINS?.trim();

  if (isProd) {
    if (!raw) {
      throw new Error(
        'CORS_ORIGINS must be set to an explicit allowlist in production when the admin UI uses credentialed cookies.',
      );
    }
    const allowed = raw
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean);
    if (allowed.length === 0 || allowed.includes('*')) {
      throw new Error(
        'CORS_ORIGINS must list explicit origins in production (wildcard * is not allowed with credentials).',
      );
    }
    return (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      if (!origin || allowed.includes(origin)) {
        callback(null, true);
        return;
      }
      callback(new Error(`Origin ${origin} is not allowed by CORS`), false);
    };
  }

  if (!raw) {
    // Dev default: reflect request origin so credentialed cookies work locally.
    return true;
  }
  return raw
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);
}

async function bootstrap() {
  const logger = new Logger('Bootstrap');
  const app = await NestFactory.create(AppModule);

  app.enableCors({
    origin: resolveCorsOrigin(),
    credentials: true,
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'x-admin-key',
      'x-api-key',
      'x-signature',
      'x-timestamp',
      'x-csrf-token',
    ],
  });

  app.use(applySecurityHeaders);
  app.setGlobalPrefix('v1');
  app.useGlobalPipes(new AcceptPayloadPipe());

  const swaggerEnabled =
    (process.env.SWAGGER_ENABLED ?? '').toLowerCase() === 'true' ||
    (process.env.NODE_ENV ?? '').toLowerCase() !== 'production';

  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('UAE-FATHOORA API')
      .setDescription('Shared multi-tenant e-invoicing platform API')
      .setVersion('1.0')
      .addTag(
        'Evatra',
        'Evatra ASP-only actions (TDD, MLS, invalid docs, delete, retry, withdraw, document-status)',
      )
      .addTag('Invoices', 'Source-system invoice create, list, status, and XML')
      .addApiKey(
        {
          type: 'apiKey',
          name: 'x-api-key',
          in: 'header',
          description: 'Integration API key',
        },
        'api-key',
      )
      .addApiKey(
        {
          type: 'apiKey',
          name: 'x-admin-key',
          in: 'header',
          description:
            'Admin API key (machine/Swagger). Browser UI uses session cookies instead.',
        },
        'admin-key',
      )
      .addApiKey(
        {
          type: 'apiKey',
          name: 'x-csrf-token',
          in: 'header',
          description: 'CSRF token for cookie-authenticated admin mutations',
        },
        'admin-session',
      )
      .build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('docs', app, document, {
      swaggerOptions: { persistAuthorization: true },
    });
    logger.log('Swagger enabled at /docs');
  } else {
    logger.log(
      'Swagger disabled (production). Set SWAGGER_ENABLED=true to expose.',
    );
  }

  const port = process.env.PORT ?? 3004;
  await app.listen(port);
  logger.log(`Listening on port ${port}`);
}
bootstrap();
