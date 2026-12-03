import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'crypto';
import type { Request, Response } from 'express';
import {
  appendSetCookie,
  buildCookie,
  clearCookie,
  parseCookies,
} from './cookie.util';

export const ADMIN_SESSION_COOKIE = 'eih_admin_session';
export const ADMIN_CSRF_COOKIE = 'eih_csrf';

type SessionRecord = {
  expiresAt: number;
  createdAt: number;
};

@Injectable()
export class AdminSessionService {
  private readonly sessions = new Map<string, SessionRecord>();

  constructor(private readonly config: ConfigService) {}

  get sessionTtlMs(): number {
    const raw = Number(this.config.get<string>('ADMIN_SESSION_TTL_MS'));
    if (Number.isFinite(raw) && raw >= 60_000) {
      return raw;
    }
    return 8 * 60 * 60 * 1000; // 8 hours
  }

  createSession(response: Response): { csrfToken: string; expiresAt: string } {
    const jti = randomBytes(24).toString('base64url');
    const now = Date.now();
    const expiresAt = now + this.sessionTtlMs;
    this.sessions.set(jti, { createdAt: now, expiresAt });

    const token = this.signToken({ jti, iat: now, exp: expiresAt });
    const csrfToken = randomBytes(32).toString('base64url');
    const cookieOpts = this.cookieOptions();

    appendSetCookie(
      response,
      buildCookie(ADMIN_SESSION_COOKIE, token, {
        ...cookieOpts,
        httpOnly: true,
        maxAgeMs: this.sessionTtlMs,
      }),
    );
    appendSetCookie(
      response,
      buildCookie(ADMIN_CSRF_COOKIE, csrfToken, {
        ...cookieOpts,
        httpOnly: false,
        maxAgeMs: this.sessionTtlMs,
      }),
    );

    return { csrfToken, expiresAt: new Date(expiresAt).toISOString() };
  }

  clearSession(request: Request, response: Response) {
    const cookies = parseCookies(request);
    const raw = cookies[ADMIN_SESSION_COOKIE];
    if (raw) {
      const payload = this.verifyToken(raw);
      if (payload?.jti) {
        this.sessions.delete(payload.jti);
      }
    }

    const cookieOpts = this.cookieOptions();
    appendSetCookie(
      response,
      clearCookie(ADMIN_SESSION_COOKIE, { ...cookieOpts, httpOnly: true }),
    );
    appendSetCookie(
      response,
      clearCookie(ADMIN_CSRF_COOKIE, { ...cookieOpts, httpOnly: false }),
    );
  }

  /**
   * Validates HttpOnly session cookie against in-memory registry (supports logout).
   */
  validateSessionCookie(request: Request): boolean {
    const cookies = parseCookies(request);
    const raw = cookies[ADMIN_SESSION_COOKIE];
    if (!raw) return false;

    const payload = this.verifyToken(raw);
    if (!payload) return false;

    // Server-managed registry: logout + process restart both invalidate sessions.
    const record = this.sessions.get(payload.jti);
    if (!record) {
      return false;
    }
    if (record.expiresAt <= Date.now()) {
      this.sessions.delete(payload.jti);
      return false;
    }
    return true;
  }

  getCsrfFromCookie(request: Request): string | undefined {
    const cookies = parseCookies(request);
    const token = cookies[ADMIN_CSRF_COOKIE];
    return token?.trim() || undefined;
  }

  csrfMatches(request: Request, headerToken: string | undefined): boolean {
    const cookieToken = this.getCsrfFromCookie(request);
    if (!cookieToken || !headerToken?.trim()) {
      return false;
    }
    return this.equalStrings(cookieToken, headerToken.trim());
  }

  adminKeysMatch(provided: string, expected: string): boolean {
    return this.equalStrings(provided, expected);
  }

  private cookieOptions(): {
    secure: boolean;
    sameSite: 'Strict' | 'Lax' | 'None';
  } {
    const isProd = (this.config.get<string>('NODE_ENV') ?? '').toLowerCase() === 'production';
    const secureFlag = (this.config.get<string>('COOKIE_SECURE') ?? '').toLowerCase();
    const secure =
      secureFlag === 'true' || (secureFlag !== 'false' && isProd);

    const sameSiteRaw = (this.config.get<string>('COOKIE_SAMESITE') ?? '').trim();
    let sameSite: 'Strict' | 'Lax' | 'None' = secure ? 'None' : 'Lax';
    if (sameSiteRaw === 'Strict' || sameSiteRaw === 'Lax' || sameSiteRaw === 'None') {
      sameSite = sameSiteRaw;
    }
    // SameSite=None requires Secure
    if (sameSite === 'None' && !secure) {
      sameSite = 'Lax';
    }
    return { secure, sameSite };
  }

  private signingKey(): Buffer {
    const explicit = this.config.get<string>('ADMIN_SESSION_SECRET')?.trim();
    const adminKey = this.config.get<string>('ADMIN_API_KEY')?.trim() ?? '';
    const material = explicit || `eih-admin-session:${adminKey}`;
    return createHash('sha256').update(material).digest();
  }

  private signToken(payload: { jti: string; iat: number; exp: number }): string {
    const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const sig = createHmac('sha256', this.signingKey())
      .update(body)
      .digest('base64url');
    return `${body}.${sig}`;
  }

  private verifyToken(
    token: string,
  ): { jti: string; iat: number; exp: number } | null {
    const [body, sig] = token.split('.');
    if (!body || !sig) return null;

    const expected = createHmac('sha256', this.signingKey())
      .update(body)
      .digest('base64url');
    if (!this.equalStrings(sig, expected)) {
      return null;
    }

    try {
      const parsed = JSON.parse(
        Buffer.from(body, 'base64url').toString('utf8'),
      ) as { jti?: string; iat?: number; exp?: number };
      if (
        typeof parsed.jti !== 'string' ||
        typeof parsed.iat !== 'number' ||
        typeof parsed.exp !== 'number'
      ) {
        return null;
      }
      if (parsed.exp <= Date.now()) {
        return null;
      }
      return { jti: parsed.jti, iat: parsed.iat, exp: parsed.exp };
    } catch {
      return null;
    }
  }

  private equalStrings(a: string, b: string): boolean {
    const aBuf = Buffer.from(a);
    const bBuf = Buffer.from(b);
    if (aBuf.length !== bBuf.length) return false;
    return timingSafeEqual(aBuf, bBuf);
  }
}
