import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { AdminSessionService } from './admin-session.service';

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

@Injectable()
export class AdminAuthGuard implements CanActivate {
  constructor(
    private readonly config: ConfigService,
    private readonly sessions: AdminSessionService,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const headerKey = this.extractAdminKey(request);
    const expected = this.config.get<string>('ADMIN_API_KEY')?.trim();

    // Machine / Swagger clients may still send x-admin-key (not used by the browser UI).
    if (headerKey) {
      if (!expected) {
        throw new UnauthorizedException(
          'ADMIN_API_KEY is not configured on the server.',
        );
      }
      if (!this.sessions.adminKeysMatch(headerKey, expected)) {
        throw new UnauthorizedException(
          'Invalid or missing admin credentials.',
        );
      }
      (request as Request & { adminAuthMethod?: string }).adminAuthMethod =
        'api-key';
      return true;
    }

    if (!this.sessions.validateSessionCookie(request)) {
      throw new UnauthorizedException('Invalid or missing admin credentials.');
    }

    (request as Request & { adminAuthMethod?: string }).adminAuthMethod =
      'session';

    const method = (request.method || 'GET').toUpperCase();
    if (!SAFE_METHODS.has(method)) {
      const csrfHeader = this.extractHeader(request, 'x-csrf-token');
      if (!this.sessions.csrfMatches(request, csrfHeader)) {
        throw new ForbiddenException(
          'Missing or invalid CSRF token for cookie-authenticated request.',
        );
      }
    }

    return true;
  }

  private extractAdminKey(request: Request): string | undefined {
    const headerKey = request.headers['x-admin-key'];
    if (typeof headerKey === 'string' && headerKey.trim()) {
      return headerKey.trim();
    }

    const auth = request.headers.authorization;
    if (typeof auth === 'string' && auth.toLowerCase().startsWith('bearer ')) {
      const token = auth.slice(7).trim();
      return token || undefined;
    }

    return undefined;
  }

  private extractHeader(request: Request, name: string): string | undefined {
    const value = request.headers[name];
    return typeof value === 'string' && value.trim() ? value.trim() : undefined;
  }
}
