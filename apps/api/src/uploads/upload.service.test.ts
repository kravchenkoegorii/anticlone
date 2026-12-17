import { randomUUID } from 'node:crypto';

import { ConfigService } from '@nestjs/config';
import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuthService } from '../auth/auth.service.js';
import { CourseService } from '../courses/course.service.js';
import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { UploadService } from './upload.service.js';

const partSize = 8_388_608;
const checksum = Buffer.alloc(32, 7).toString('base64');
const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://antiplagiarism:antiplagiarism@localhost:5432/antiplagiarism';

function configuration(): ConfigService {
  return new ConfigService({
    DATABASE_URL: databaseUrl,
    AUTH_ACCESS_SECRET: 'upload-test-access-secret-at-least-32-characters',
    AUTH_REFRESH_PEPPER: 'upload-test-refresh-pepper-at-least-32-characters',
    AUTH_ACCESS_TTL_SECONDS: 900,
    AUTH_REFRESH_TTL_SECONDS: 86_400,
    S3_ENDPOINT: 'http://127.0.0.1:9000',
    S3_PUBLIC_ENDPOINT: 'http://127.0.0.1:9000',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY: 'test',
    S3_SECRET_KEY: 'test-secret',
    S3_RAW_UPLOADS_BUCKET: 'raw-uploads',
    S3_SOURCE_BUNDLES_BUCKET: 'source-bundles',
    S3_ANALYSIS_ARTIFACTS_BUCKET: 'analysis-artifacts',
    S3_REPORTS_BUCKET: 'reports',
    UPLOAD_PART_SIZE_BYTES: partSize,
    UPLOAD_MAX_ARCHIVE_BYTES: partSize * 3,
    UPLOAD_SESSION_TTL_SECONDS: 86_400,
    UPLOAD_URL_TTL_SECONDS: 900,
    UPLOAD_MAX_ACTIVE_PER_USER: 20,
  });
}

describe('resumable upload service', () => {
  let prisma: PrismaService;
  let storage: ObjectStorageService;
  let uploads: UploadService;
  let ownerId: string;
  let strangerId: string;
  let assignmentId: string;
  let uploadSequence = 0;

  beforeAll(async () => {
    prisma = new PrismaService(configuration());
    await prisma.onModuleInit();
    storage = new ObjectStorageService(configuration());
    uploads = new UploadService(prisma, storage, configuration());
    const auth = new AuthService(prisma, configuration());
    const courses = new CourseService(prisma);
    const owner = await auth.register(
      {
        email: `upload-owner-${randomUUID()}@integration.test`,
        displayName: 'Upload owner',
        password: 'correct-horse-battery-staple',
      },
      {},
    );
    const stranger = await auth.register(
      {
        email: `upload-stranger-${randomUUID()}@integration.test`,
        displayName: 'Upload stranger',
        password: 'correct-horse-battery-staple',
      },
      {},
    );
    ownerId = owner.user.id;
    strangerId = stranger.user.id;
    const course = await courses.createCourse(ownerId, { name: 'Upload integration' });
    const assignment = await courses.createAssignment(ownerId, course.id, {
      name: 'Multipart fixture',
      language: 'GO',
      rawRetentionDays: 7,
    });
    assignmentId = assignment.id;
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await prisma.client.uploadSession.deleteMany({ where: { assignmentId } });
  });

  afterAll(async () => {
    await prisma.client.$transaction([
      prisma.client.course.deleteMany({
        where: { owner: { email: { endsWith: '@integration.test' } } },
      }),
      prisma.client.user.deleteMany({ where: { email: { endsWith: '@integration.test' } } }),
    ]);
    storage.onModuleDestroy();
    await prisma.onModuleDestroy();
  });

  function mockCreate(): void {
    vi.spyOn(storage, 'createMultipartUpload').mockImplementation(() => {
      uploadSequence += 1;
      return Promise.resolve(`provider-upload-${String(uploadSequence)}`);
    });
  }

  async function create(expectedBytes = partSize * 2) {
    mockCreate();
    return uploads.create(ownerId, assignmentId, { originalName: 'batch.zip', expectedBytes });
  }

  it('supports concurrent sessions but hides them from another user', async () => {
    mockCreate();
    const [first, second] = await Promise.all([
      uploads.create(ownerId, assignmentId, { originalName: 'first.zip', expectedBytes: 100 }),
      uploads.create(ownerId, assignmentId, { originalName: 'second.zip', expectedBytes: 100 }),
    ]);
    expect(first.id).not.toBe(second.id);
    await expect(uploads.get(strangerId, first.id)).rejects.toBeInstanceOf(NotFoundException);
  });

  it('rejects oversized archives before creating provider state', async () => {
    const createProvider = vi.spyOn(storage, 'createMultipartUpload');
    await expect(
      uploads.create(ownerId, assignmentId, {
        originalName: 'too-large.zip',
        expectedBytes: partSize * 3 + 1,
      }),
    ).rejects.toBeInstanceOf(PayloadTooLargeException);
    expect(createProvider).not.toHaveBeenCalled();
  });

  it('reports uploaded parts for resume and refreshes signed URLs', async () => {
    const session = await create(100);
    vi.spyOn(storage, 'listUploadParts').mockResolvedValue([
      { partNumber: 1, etag: 'etag-1', sizeBytes: 100, checksum },
    ]);
    const presign = vi
      .spyOn(storage, 'presignUploadPart')
      .mockResolvedValueOnce('https://storage.test/first')
      .mockResolvedValueOnce('https://storage.test/refreshed');

    expect((await uploads.get(ownerId, session.id)).parts).toHaveLength(1);
    const first = await uploads.presign(ownerId, session.id, {
      parts: [{ partNumber: 1, checksum }],
    });
    const refreshed = await uploads.presign(ownerId, session.id, {
      parts: [{ partNumber: 1, checksum }],
    });
    expect(first.parts[0]?.url).not.toBe(refreshed.parts[0]?.url);
    expect(presign).toHaveBeenCalledTimes(2);
  });

  it('rejects incomplete and corrupted part manifests', async () => {
    const session = await create();
    vi.spyOn(storage, 'objectSize').mockResolvedValue(undefined);
    vi.spyOn(storage, 'listUploadParts').mockResolvedValue([
      { partNumber: 1, etag: 'etag-1', sizeBytes: partSize, checksum: 'different' },
    ]);
    await expect(
      uploads.complete(ownerId, session.id, {
        parts: [{ partNumber: 1, etag: 'etag-1', sizeBytes: partSize, checksum }],
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('completes once, verifies the object, and makes retries idempotent', async () => {
    const expectedBytes = partSize + 123;
    const session = await create(expectedBytes);
    const completedParts = [
      { partNumber: 1, etag: 'etag-1', sizeBytes: partSize, checksum },
      { partNumber: 2, etag: 'etag-2', sizeBytes: 123, checksum },
    ];
    vi.spyOn(storage, 'listUploadParts').mockResolvedValue(completedParts);
    vi.spyOn(storage, 'objectSize')
      .mockResolvedValueOnce(undefined)
      .mockResolvedValue(expectedBytes);
    const completeProvider = vi.spyOn(storage, 'completeMultipartUpload').mockResolvedValue();
    vi.spyOn(storage, 'sha256').mockResolvedValue('verified-sha256');

    const completed = await uploads.complete(ownerId, session.id, { parts: completedParts });
    const repeated = await uploads.complete(ownerId, session.id, { parts: completedParts });
    expect(completed).toMatchObject({ status: 'COMPLETED', archiveChecksum: 'verified-sha256' });
    expect(repeated.status).toBe('COMPLETED');
    expect(completeProvider).toHaveBeenCalledTimes(1);
  });

  it('aborts provider state and makes cancel idempotent', async () => {
    const session = await create(100);
    const abort = vi.spyOn(storage, 'abortMultipartUpload').mockResolvedValue();
    expect((await uploads.cancel(ownerId, session.id)).status).toBe('CANCELED');
    expect((await uploads.cancel(ownerId, session.id)).status).toBe('CANCELED');
    expect(abort).toHaveBeenCalledTimes(1);
  });
});
