import { UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AdminAuthGuard } from '../auth/admin-auth.guard';
import { AdminSessionService } from '../auth/admin-session.service';

/**
 * Unauthorized access to Admin invoice recovery endpoints is enforced by
 * AdminAuthGuard on AdminInvoicesController (attach-tracking-id / reconcile).
 */
describe('AdminInvoicesController auth gate', () => {
  function createGuard(adminKey = 'secret-admin-key') {
    const config = {
      get: jest.fn((key: string) =>
        key === 'ADMIN_API_KEY' ? adminKey : undefined,
      ),
    } as unknown as ConfigService;
    const sessions = {
      adminKeysMatch: jest.fn(
        (a: string, b: string) => Boolean(a) && a === b,
      ),
      validateSessionCookie: jest.fn().mockReturnValue(false),
      csrfMatches: jest.fn().mockReturnValue(false),
    } as unknown as AdminSessionService;
    return new AdminAuthGuard(config, sessions);
  }

  function mockContext(headers: Record<string, string> = {}) {
    const request = {
      method: 'POST',
      headers,
    };
    return {
      switchToHttp: () => ({
        getRequest: () => request,
      }),
    } as never;
  }

  it('rejects requests without admin credentials', () => {
    const guard = createGuard();
    expect(() => guard.canActivate(mockContext())).toThrow(
      UnauthorizedException,
    );
  });

  it('rejects invalid x-admin-key', () => {
    const guard = createGuard();
    expect(() =>
      guard.canActivate(mockContext({ 'x-admin-key': 'wrong' })),
    ).toThrow(UnauthorizedException);
  });

  it('allows valid x-admin-key used by machine clients', () => {
    const guard = createGuard();
    expect(
      guard.canActivate(mockContext({ 'x-admin-key': 'secret-admin-key' })),
    ).toBe(true);
  });
});
