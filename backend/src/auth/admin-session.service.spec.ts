import { ConfigService } from '@nestjs/config';
import { AdminSessionService, ADMIN_CSRF_COOKIE, ADMIN_SESSION_COOKIE } from './admin-session.service';

function mockResponse() {
  const headers: Record<string, string | string[]> = {};
  return {
    headers,
    getHeader: (name: string) => headers[name],
    setHeader: (name: string, value: string | string[]) => {
      headers[name] = value;
    },
  } as any;
}

function mockRequest(cookieHeader?: string) {
  return {
    headers: cookieHeader ? { cookie: cookieHeader } : {},
  } as any;
}

describe('AdminSessionService', () => {
  const config = {
    get: (key: string) => {
      if (key === 'ADMIN_API_KEY') return 'test-admin-key';
      if (key === 'ADMIN_SESSION_TTL_MS') return '3600000';
      if (key === 'NODE_ENV') return 'development';
      if (key === 'COOKIE_SECURE') return 'false';
      if (key === 'COOKIE_SAMESITE') return 'Lax';
      return undefined;
    },
  } as ConfigService;

  it('creates HttpOnly session + readable CSRF cookies', () => {
    const sessions = new AdminSessionService(config);
    const res = mockResponse();
    const created = sessions.createSession(res);
    expect(created.csrfToken).toBeTruthy();

    const setCookie = res.headers['Set-Cookie'];
    const cookies = Array.isArray(setCookie) ? setCookie : [setCookie];
    expect(cookies.some((c: string) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`) && c.includes('HttpOnly'))).toBe(
      true,
    );
    expect(cookies.some((c: string) => c.startsWith(`${ADMIN_CSRF_COOKIE}=`) && !c.includes('HttpOnly'))).toBe(
      true,
    );
  });

  it('validates session cookie and enforces CSRF match', () => {
    const sessions = new AdminSessionService(config);
    const res = mockResponse();
    const created = sessions.createSession(res);
    const setCookie = res.headers['Set-Cookie'] as string[];
    const sessionCookie = setCookie
      .find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`))!
      .split(';')[0];
    const csrfCookie = setCookie
      .find((c) => c.startsWith(`${ADMIN_CSRF_COOKIE}=`))!
      .split(';')[0];

    const req = mockRequest(`${sessionCookie}; ${csrfCookie}`);
    expect(sessions.validateSessionCookie(req)).toBe(true);
    expect(sessions.csrfMatches(req, created.csrfToken)).toBe(true);
    expect(sessions.csrfMatches(req, 'wrong')).toBe(false);
  });

  it('clears session on logout', () => {
    const sessions = new AdminSessionService(config);
    const res = mockResponse();
    sessions.createSession(res);
    const setCookie = res.headers['Set-Cookie'] as string[];
    const sessionCookie = setCookie
      .find((c) => c.startsWith(`${ADMIN_SESSION_COOKIE}=`))!
      .split(';')[0];
    const req = mockRequest(sessionCookie);
    expect(sessions.validateSessionCookie(req)).toBe(true);

    const logoutRes = mockResponse();
    sessions.clearSession(req, logoutRes);
    expect(sessions.validateSessionCookie(req)).toBe(false);
  });
});
