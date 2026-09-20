import { randomUUID } from 'node:crypto';

import { ProgrammingLanguage } from '@antiplagiarism/database';
import { ConfigService } from '@nestjs/config';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { CourseService } from '../courses/course.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { AuthService } from './auth.service.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://antiplagiarism:antiplagiarism@localhost:5432/antiplagiarism';

function configuration(accessTtlSeconds = 900): ConfigService {
  return new ConfigService({
    DATABASE_URL: databaseUrl,
    AUTH_ACCESS_SECRET: 'integration-access-secret-at-least-32-characters',
    AUTH_REFRESH_PEPPER: 'integration-refresh-pepper-at-least-32-characters',
    AUTH_ACCESS_TTL_SECONDS: accessTtlSeconds,
    AUTH_REFRESH_TTL_SECONDS: 86_400,
  });
}

function credentials(prefix: string) {
  return {
    email: `${prefix}-${randomUUID()}@integration.test`,
    displayName: `${prefix} reviewer`,
    password: 'correct-horse-battery-staple',
  };
}

describe('authentication and course ownership integration', () => {
  let prisma: PrismaService;
  let auth: AuthService;
  let courses: CourseService;

  beforeAll(async () => {
    prisma = new PrismaService(configuration());
    await prisma.onModuleInit();
    auth = new AuthService(prisma, configuration());
    courses = new CourseService(prisma);
  });

  afterAll(async () => {
    await prisma.client.$transaction([
      prisma.client.course.deleteMany({
        where: { owner: { email: { endsWith: '@integration.test' } } },
      }),
      prisma.client.user.deleteMany({ where: { email: { endsWith: '@integration.test' } } }),
    ]);
    await prisma.onModuleDestroy();
  });

  it('normalizes email, stores Argon2id, and rotates refresh sessions once', async () => {
    const input = credentials('rotation');
    input.email = input.email.toUpperCase();
    const registered = await auth.register(input, { userAgent: 'vitest' });
    const stored = await prisma.client.user.findUniqueOrThrow({
      where: { id: registered.user.id },
    });

    expect(stored.email).toBe(input.email.toLowerCase());
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);

    const rotated = await auth.refresh(registered.refreshToken, { userAgent: 'vitest' });
    expect(rotated.refreshToken).not.toBe(registered.refreshToken);
    await expect(auth.refresh(registered.refreshToken, {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(await auth.verifyAccessToken(rotated.accessToken)).toMatchObject({
      id: registered.user.id,
    });
  });

  it('revokes the refresh session on logout', async () => {
    const registered = await auth.register(credentials('logout'), {});
    await auth.logout(registered.refreshToken, {});
    await expect(auth.refresh(registered.refreshToken, {})).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('rejects an expired access token', async () => {
    const shortAuth = new AuthService(prisma, configuration(1));
    const registered = await shortAuth.register(credentials('expiry'), {});
    await new Promise((resolve) => setTimeout(resolve, 1_100));
    await expect(shortAuth.verifyAccessToken(registered.accessToken)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does not reveal or mutate another owner course', async () => {
    const alice = await auth.register(credentials('alice'), {});
    const bob = await auth.register(credentials('bob'), {});
    const course = await courses.createCourse(alice.user.id, {
      name: 'Algorithms',
      description: 'Tenant isolation fixture',
    });
    await courses.createAssignment(alice.user.id, course.id, {
      name: 'Graphs without graph similarity',
      language: ProgrammingLanguage.GO,
      rawRetentionDays: 7,
    });

    await expect(courses.getCourse(bob.user.id, course.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
    await expect(
      courses.updateCourse(bob.user.id, course.id, { name: 'Hijacked course' }),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(await courses.getCourse(alice.user.id, course.id)).toMatchObject({
      name: 'Algorithms',
      assignments: [{ language: ProgrammingLanguage.GO }],
    });
  });
});
