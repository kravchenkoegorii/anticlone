import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import { PrismaService } from '../infrastructure/prisma.service.js';
import { Inject, Injectable, ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { hash, verify, argon2id } from 'argon2';
import { jwtVerify, SignJWT } from 'jose';

import type { AuthenticatedUser, SessionTokens } from './auth.types.js';
import type { LoginDto, RegisterDto } from './auth.dto.js';

const issuer = 'anticlone-api';
const audience = 'anticlone-web';
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function publicUser(user: { id: string; email: string; displayName: string }): AuthenticatedUser {
  return { id: user.id, email: user.email, displayName: user.displayName };
}

function isUniqueConstraintError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002';
}

@Injectable()
export class AuthService {
  private readonly accessSecret: Uint8Array;
  private readonly refreshPepper: string;
  private readonly accessTtlSeconds: number;
  private readonly refreshTtlSeconds: number;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.accessSecret = new TextEncoder().encode(config.getOrThrow<string>('AUTH_ACCESS_SECRET'));
    this.refreshPepper = config.getOrThrow<string>('AUTH_REFRESH_PEPPER');
    this.accessTtlSeconds = config.getOrThrow<number>('AUTH_ACCESS_TTL_SECONDS');
    this.refreshTtlSeconds = config.getOrThrow<number>('AUTH_REFRESH_TTL_SECONDS');
  }

  async register(dto: RegisterDto, metadata: RequestMetadata): Promise<SessionTokens> {
    const email = dto.email.trim().toLowerCase();
    const displayName = dto.displayName.trim();
    const passwordHash = await hash(dto.password, {
      type: argon2id,
      memoryCost: 19_456,
      timeCost: 2,
      parallelism: 1,
      hashLength: 32,
    });

    try {
      const user = await this.prisma.client.user.create({
        data: { email, displayName, passwordHash },
      });
      await this.audit(user.id, 'auth.register', 'User', user.id, metadata.requestId);
      return await this.createSession(publicUser(user), metadata);
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new ConflictException('An account with this email already exists.');
      }
      throw error;
    }
  }

  async login(dto: LoginDto, metadata: RequestMetadata): Promise<SessionTokens> {
    const email = dto.email.trim().toLowerCase();
    const user = await this.prisma.client.user.findUnique({ where: { email } });
    const valid = user === null ? false : await verify(user.passwordHash, dto.password);
    if (!valid || user === null) {
      await this.audit(null, 'auth.login_failed', 'User', null, metadata.requestId, { email });
      throw new UnauthorizedException('Invalid email or password.');
    }

    await this.audit(user.id, 'auth.login', 'User', user.id, metadata.requestId);
    return this.createSession(publicUser(user), metadata);
  }

  async refresh(
    refreshToken: string | undefined,
    metadata: RequestMetadata,
  ): Promise<SessionTokens> {
    if (refreshToken === undefined) {
      throw new UnauthorizedException('Session is not valid.');
    }
    const tokenHash = this.hashRefreshToken(refreshToken);
    const current = await this.prisma.client.refreshSession.findUnique({
      where: { tokenHash },
      include: { user: true },
    });
    if (current === null) {
      throw new UnauthorizedException('Session is not valid.');
    }
    if (current.revokedAt !== null || current.expiresAt <= new Date()) {
      throw new UnauthorizedException('Session is not valid.');
    }

    const nextToken = this.newOpaqueToken();
    const nextId = randomUUID();
    const nextHash = this.hashRefreshToken(nextToken);
    const expiresAt = new Date(Date.now() + this.refreshTtlSeconds * 1_000);
    const rotated = await this.prisma.client.$transaction(async (transaction) => {
      const update = await transaction.refreshSession.updateMany({
        where: { id: current.id, revokedAt: null },
        data: { revokedAt: new Date(), replacedById: nextId },
      });
      if (update.count !== 1) {
        return false;
      }
      await transaction.refreshSession.create({
        data: {
          id: nextId,
          userId: current.userId,
          tokenHash: nextHash,
          expiresAt,
          userAgent: metadata.userAgent ?? null,
          ipHash: this.hashIp(metadata.ip) ?? null,
        },
      });
      return true;
    });
    if (!rotated) {
      throw new UnauthorizedException('Session is not valid.');
    }

    await this.audit(current.userId, 'auth.refresh', 'RefreshSession', nextId, metadata.requestId);
    return {
      accessToken: await this.signAccessToken(publicUser(current.user)),
      refreshToken: nextToken,
      csrfToken: this.newOpaqueToken(),
      user: publicUser(current.user),
    };
  }

  async logout(refreshToken: string | undefined, metadata: RequestMetadata): Promise<void> {
    if (refreshToken === undefined) {
      return;
    }
    const session = await this.prisma.client.refreshSession.findUnique({
      where: { tokenHash: this.hashRefreshToken(refreshToken) },
      select: { id: true, userId: true },
    });
    if (session === null) {
      return;
    }
    await this.prisma.client.refreshSession.updateMany({
      where: { id: session.id, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    await this.audit(
      session.userId,
      'auth.logout',
      'RefreshSession',
      session.id,
      metadata.requestId,
    );
  }

  async verifyAccessToken(token: string): Promise<AuthenticatedUser> {
    try {
      const { payload } = await jwtVerify(token, this.accessSecret, {
        issuer: [issuer, 'antiplagiarism-api', 'antiplagitarism-api'],
        audience: [audience, 'antiplagiarism-web', 'antiplagitarism-web'],
      });
      if (
        typeof payload.sub !== 'string' ||
        typeof payload.email !== 'string' ||
        typeof payload.displayName !== 'string'
      ) {
        throw new Error('Missing access token claims');
      }
      return { id: payload.sub, email: payload.email, displayName: payload.displayName };
    } catch {
      throw new UnauthorizedException('Authentication is required.');
    }
  }

  private async createSession(
    user: AuthenticatedUser,
    metadata: RequestMetadata,
  ): Promise<SessionTokens> {
    const refreshToken = this.newOpaqueToken();
    await this.prisma.client.refreshSession.create({
      data: {
        userId: user.id,
        tokenHash: this.hashRefreshToken(refreshToken),
        expiresAt: new Date(Date.now() + this.refreshTtlSeconds * 1_000),
        userAgent: metadata.userAgent ?? null,
        ipHash: this.hashIp(metadata.ip) ?? null,
      },
    });
    return {
      accessToken: await this.signAccessToken(user),
      refreshToken,
      csrfToken: this.newOpaqueToken(),
      user,
    };
  }

  private signAccessToken(user: AuthenticatedUser): Promise<string> {
    return new SignJWT({ email: user.email, displayName: user.displayName })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(user.id)
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(Math.floor(Date.now() / 1_000) + this.accessTtlSeconds)
      .sign(this.accessSecret);
  }

  private newOpaqueToken(): string {
    return randomBytes(32).toString('base64url');
  }

  private hashRefreshToken(token: string): string {
    return createHmac('sha256', this.refreshPepper).update(token).digest('hex');
  }

  private hashIp(ip: string | undefined): string | undefined {
    return ip === undefined
      ? undefined
      : createHmac('sha256', this.refreshPepper).update(ip).digest('hex');
  }

  private async audit(
    actorUserId: string | null,
    action: string,
    resourceType: string,
    resourceId: string | null,
    requestId: string | undefined,
    metadata?: Record<string, string>,
  ): Promise<void> {
    await this.prisma.client.auditEvent.create({
      data: {
        actorUserId,
        action,
        resourceType,
        resourceId,
        requestId: requestId !== undefined && uuidPattern.test(requestId) ? requestId : null,
        ...(metadata === undefined ? {} : { metadata }),
      },
    });
  }
}

export interface RequestMetadata {
  requestId?: string;
  userAgent?: string;
  ip?: string;
}
