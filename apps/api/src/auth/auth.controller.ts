import { randomBytes } from 'node:crypto';

import { AuthService, type RequestMetadata } from './auth.service.js';
import { AccessGuard, cookieValue, CsrfGuard } from './auth.guards.js';
import { LoginDto, RegisterDto } from './auth.dto.js';
import type { AuthenticatedRequest, SessionTokens } from './auth.types.js';
import { Body, Controller, Get, HttpCode, Inject, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Throttle } from '@nestjs/throttler';
import { stringifySetCookie } from 'cookie';

interface CookieResponse {
  setHeader(name: string, value: string[]): void;
}

@Controller('auth')
export class AuthController {
  private readonly secureCookies: boolean;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.secureCookies = config.getOrThrow<boolean>('COOKIE_SECURE');
    this.accessTtlSeconds = config.getOrThrow<number>('AUTH_ACCESS_TTL_SECONDS');
    this.refreshTtlSeconds = config.getOrThrow<number>('AUTH_REFRESH_TTL_SECONDS');
  }

  @Get('csrf')
  csrf(@Res({ passthrough: true }) response: CookieResponse) {
    const csrfToken = randomBytes(32).toString('base64url');
    response.setHeader('Set-Cookie', [this.csrfCookie(csrfToken)]);
    return { csrfToken };
  }

  @Post('register')
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async register(
    @Body() dto: RegisterDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const session = await this.auth.register(dto, this.metadata(request));
    this.setSessionCookies(response, session);
    return { user: session.user };
  }

  @Post('login')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const session = await this.auth.login(dto, this.metadata(request));
    this.setSessionCookies(response, session);
    return { user: session.user };
  }

  @Post('refresh')
  @HttpCode(200)
  @UseGuards(CsrfGuard)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async refresh(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ) {
    const session = await this.auth.refresh(
      cookieValue(request, 'refresh_token'),
      this.metadata(request),
    );
    this.setSessionCookies(response, session);
    return { user: session.user };
  }

  @Post('logout')
  @HttpCode(204)
  @UseGuards(CsrfGuard)
  async logout(
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: CookieResponse,
  ): Promise<void> {
    await this.auth.logout(cookieValue(request, 'refresh_token'), this.metadata(request));
    response.setHeader('Set-Cookie', [
      this.expiredCookie('access_token', '/'),
      this.expiredCookie('refresh_token', '/v1/auth'),
      this.expiredCookie('csrf_token', '/'),
    ]);
  }

  @Get('me')
  @UseGuards(AccessGuard)
  me(@Req() request: AuthenticatedRequest) {
    return { user: request.user };
  }

  private setSessionCookies(response: CookieResponse, session: SessionTokens): void {
    response.setHeader('Set-Cookie', [
      stringifySetCookie({
        name: 'access_token',
        value: session.accessToken,
        httpOnly: true,
        secure: this.secureCookies,
        sameSite: 'strict',
        path: '/',
        maxAge: this.accessTtlSeconds,
      }),
      stringifySetCookie({
        name: 'refresh_token',
        value: session.refreshToken,
        httpOnly: true,
        secure: this.secureCookies,
        sameSite: 'strict',
        path: '/v1/auth',
        maxAge: this.refreshTtlSeconds,
      }),
      this.csrfCookie(session.csrfToken),
    ]);
  }

  private csrfCookie(value: string): string {
    return stringifySetCookie({
      name: 'csrf_token',
      value,
      httpOnly: false,
      secure: this.secureCookies,
      sameSite: 'strict',
      path: '/',
      maxAge: this.refreshTtlSeconds,
    });
  }

  private expiredCookie(name: string, path: string): string {
    return stringifySetCookie({
      name,
      value: '',
      httpOnly: name !== 'csrf_token',
      secure: this.secureCookies,
      sameSite: 'strict',
      path,
      maxAge: 0,
    });
  }

  private metadata(request: AuthenticatedRequest): RequestMetadata {
    const userAgent = request.headers['user-agent'];
    const forwarded = request.headers['x-forwarded-for'];
    const normalizedUserAgent = Array.isArray(userAgent) ? userAgent[0] : userAgent;
    const ip = Array.isArray(forwarded) ? forwarded[0] : forwarded?.split(',')[0]?.trim();
    return {
      ...(request.requestId === undefined ? {} : { requestId: request.requestId }),
      ...(normalizedUserAgent === undefined ? {} : { userAgent: normalizedUserAgent }),
      ...(ip === undefined ? {} : { ip }),
    };
  }
}
