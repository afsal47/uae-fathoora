import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'crypto';
import type { Request, Response } from 'express';
import {
  appendSetCookie,
  buildCookie,
  clearCookie,
  parseCookies,
} from './cookie.util';

export const ADMIN_SESSION_COOKIE = 'eih_admin_session';
export const ADMIN_CSRF_COOKIE = 'eih_csrf';

@Injectable()
export class AdminSessionService {
  /**
   * Logout blacklist only. Valid sessions are proven by the signed cookie
   * (survives Nest watch restarts). Revocations are best-effort in-process.
   */
  private readonly revoked = new Map<string, number>();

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
        this.revoked.set(payload.jti, payload.exp);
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
   * Validates HttpOnly session cookie by signature + expiry.
   * Does not require an in-memory session row, so Nest watch restarts
   * do not force the admin UI to log in again.
   */
  validateSessionCookie(request: Request): boolean {
    this.pruneRevoked();

    const cookies = parseCookies(request);
    const raw = cookies[ADMIN_SESSION_COOKIE];
    if (!raw) return false;

    const payload = this.verifyToken(raw);
    if (!payload) return false;

    if (this.revoked.has(payload.jti)) {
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

  private pruneRevoked() {
    const now = Date.now();
    for (const [jti, exp] of this.revoked) {
      if (exp <= now) {
        this.revoked.delete(jti);
      }
    }
  }

  private cookieOptions(): {
    secure: boolean;
    sameSite: 'Strict' | 'Lax' | 'None';
  } {
    const isProd =
      (this.config.get<string>('NODE_ENV') ?? '').toLowerCase() ===
      'production';
    const secureFlag = (
      this.config.get<string>('COOKIE_SECURE') ?? ''
    ).toLowerCase();
    const secure = secureFlag === 'true' || (secureFlag !== 'false' && isProd);

    const sameSiteRaw = (
      this.config.get<string>('COOKIE_SAMESITE') ?? ''
    ).trim();
    let sameSite: 'Strict' | 'Lax' | 'None' = secure ? 'None' : 'Lax';
    if (
      sameSiteRaw === 'Strict' ||
      sameSiteRaw === 'Lax' ||
      sameSiteRaw === 'None'
    ) {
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

  private signToken(payload: {
    jti: string;
    iat: number;
    exp: number;
  }): string {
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
