import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
  UsePipes,
  ValidationPipe,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  ApiOkResponse,
  ApiOperation,
  ApiSecurity,
  ApiTags,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminAuthGuard } from './admin-auth.guard';
import { AdminSessionService } from './admin-session.service';
import { AdminLoginDto } from './dto/admin-login.dto';
import { RateLimitService } from './rate-limit.service';

@ApiTags('Admin Auth')
@Controller('admin/auth')
@UsePipes(
  new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: true,
  }),
)
export class AdminAuthController {
  constructor(
    private readonly config: ConfigService,
    private readonly sessions: AdminSessionService,
    private readonly rateLimit: RateLimitService,
  ) {}

  @Post('login')
  @HttpCode(200)
  @ApiOperation({
    summary: 'Exchange ADMIN_API_KEY for a short-lived HttpOnly session cookie',
  })
  @ApiOkResponse({
    description:
      'Session established; Set-Cookie includes eih_admin_session + eih_csrf',
  })
  login(
    @Body() dto: AdminLoginDto,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    const ip =
      (typeof request.headers['x-forwarded-for'] === 'string'
        ? request.headers['x-forwarded-for'].split(',')[0]?.trim()
        : undefined) ||
      request.ip ||
      'unknown';

    const limited = this.rateLimit.hit(`admin-login:${ip}`, 5, 60_000);
    if (!limited.allowed) {
      response.setHeader('Retry-After', String(limited.retryAfterSec));
      throw new HttpException(
        'Too many login attempts. Try again shortly.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const expected = this.config.get<string>('ADMIN_API_KEY')?.trim();
    if (!expected) {
      throw new UnauthorizedException(
        'ADMIN_API_KEY is not configured on the server.',
      );
    }

    const provided = dto.adminKey?.trim() ?? '';
    if (!provided || !this.sessions.adminKeysMatch(provided, expected)) {
      throw new UnauthorizedException('Invalid or missing admin credentials.');
    }

    const session = this.sessions.createSession(response);
    return {
      ok: true,
      csrfToken: session.csrfToken,
      expiresAt: session.expiresAt,
    };
  }

  @Post('logout')
  @HttpCode(200)
  @UseGuards(AdminAuthGuard)
  @ApiSecurity('admin-session')
  @ApiOperation({ summary: 'Invalidate admin session and clear cookies' })
  logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    this.sessions.clearSession(request, response);
    return { ok: true };
  }

  @Get('me')
  @UseGuards(AdminAuthGuard)
  @ApiSecurity('admin-session')
  @ApiOperation({ summary: 'Check whether the current admin session is valid' })
  me(@Req() request: Request) {
    return {
      ok: true,
      authMethod: (request as Request & { adminAuthMethod?: string })
        .adminAuthMethod,
    };
  }
}
