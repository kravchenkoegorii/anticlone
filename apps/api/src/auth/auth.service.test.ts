import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import { SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';

import type { PrismaService } from '../infrastructure/prisma.service.js';
import { AuthService } from './auth.service.js';

const secret = 'rename-test-access-secret-at-least-32-characters';
const user = {
  id: 'f72b175e-c806-425e-bd5f-135cf4e21a9d',
  email: 'reviewer@example.test',
  displayName: 'Reviewer',
};
const auth = new AuthService(
  {} as PrismaService,
  new ConfigService({
    AUTH_ACCESS_SECRET: secret,
    AUTH_REFRESH_PEPPER: 'rename-test-refresh-pepper-at-least-32-characters',
    AUTH_ACCESS_TTL_SECONDS: 900,
    AUTH_REFRESH_TTL_SECONDS: 86_400,
  }),
);

async function accessToken(issuer: string, audience: string, expiresAt = '15m') {
  return new SignJWT({ email: user.email, displayName: user.displayName })
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(user.id)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(new TextEncoder().encode(secret));
}

describe('access tokens after the project rename', () => {
  it.each([
    ['anticlone-api', 'anticlone-web'],
    ['antiplagiarism-api', 'antiplagiarism-web'],
    ['antiplagitarism-api', 'antiplagitarism-web'],
  ])('accepts a valid token from %s for %s', async (issuer, audience) => {
    await expect(auth.verifyAccessToken(await accessToken(issuer, audience))).resolves.toEqual(
      user,
    );
  });

  it.each([
    ['other-api', 'anticlone-web'],
    ['anticlone-api', 'other-web'],
  ])('rejects a token from %s for %s', async (issuer, audience) => {
    await expect(
      auth.verifyAccessToken(await accessToken(issuer, audience)),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects expired tokens with either project name', async () => {
    for (const name of ['anticlone', 'antiplagiarism', 'antiplagitarism']) {
      const token = await accessToken(`${name}-api`, `${name}-web`, '-1m');
      await expect(auth.verifyAccessToken(token)).rejects.toBeInstanceOf(UnauthorizedException);
    }
  });
});
