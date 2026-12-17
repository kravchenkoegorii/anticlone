import { timingSafeEqual } from 'node:crypto';

import { AuthService } from './auth.service.js';
import type { AuthenticatedRequest } from './auth.types.js';
import {
  type CanActivate,
  type ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { parseCookie } from 'cookie';

function cookies(request: AuthenticatedRequest): Record<string, string | undefined> {
  const raw = request.headers.cookie;
  return parseCookie(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''));
}

export function cookieValue(request: AuthenticatedRequest, name: string): string | undefined {
  return cookies(request)[name];
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = cookieValue(request, 'access_token');
    if (token === undefined) {
      throw new UnauthorizedException('Authentication is required.');
    }
    request.user = await this.auth.verifyAccessToken(token);
    return true;
  }
}

@Injectable()
export class CsrfGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers['x-csrf-token'];
    const provided = Array.isArray(header) ? header[0] : header;
    const expected = cookieValue(request, 'csrf_token');
    if (provided === undefined || expected === undefined) {
      throw new ForbiddenException('CSRF token is missing or invalid.');
    }
    const providedBytes = Buffer.from(provided);
    const expectedBytes = Buffer.from(expected);
    if (
      providedBytes.length !== expectedBytes.length ||
      !timingSafeEqual(providedBytes, expectedBytes)
    ) {
      throw new ForbiddenException('CSRF token is missing or invalid.');
    }
    return true;
  }
}
