import { createHash, randomUUID } from 'node:crypto';
import { copyFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { IngestionStatus, ProgrammingLanguage, UploadStatus } from '@anticlone/database';
import { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import yazl from 'yazl';

import { AuthService } from '../auth/auth.service.js';
import { CourseService } from '../courses/course.service.js';
import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { IngestionService } from './ingestion.service.js';
import type { IngestionPreview } from './zip-scanner.js';

const databaseUrl =
  process.env.DATABASE_URL ??
  'postgresql://antiplagiarism:antiplagiarism@localhost:5432/antiplagiarism';

function configuration(): ConfigService {
  return new ConfigService({
    DATABASE_URL: databaseUrl,
    AUTH_ACCESS_SECRET: 'ingestion-test-access-secret-at-least-32-characters',
    AUTH_REFRESH_PEPPER: 'ingestion-test-refresh-pepper-at-least-32-characters',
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
    INGEST_MAX_FILES: 100,
    INGEST_MAX_UNCOMPRESSED_BYTES: 2_000_000,
    INGEST_MAX_SOURCE_FILE_BYTES: 200_000,
    INGEST_MAX_DEPTH: 10,
    INGEST_MAX_COMPRESSION_RATIO: 100,
  });
}

async function archive(): Promise<string> {
  const zip = new yazl.ZipFile();
  zip.addBuffer(Buffer.from('export const one = 1;\n'), 'batch/alice/main.ts');
  zip.addBuffer(Buffer.from('export const helper = 2;\n'), 'batch/alice/helper.ts');
  zip.addBuffer(Buffer.from('export const two = 2;\n'), 'batch/bob/main.ts');
  zip.addBuffer(Buffer.from('print("excluded")\n'), 'batch/bob/main.py');
  zip.addBuffer(Buffer.from('export const shared = true;\n'), 'batch/starter/base.ts');
  const chunks: Buffer[] = [];
  const sink = new PassThrough();
  sink.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<void>((resolve, reject) => {
    sink.once('end', resolve);
    sink.once('error', reject);
  });
  zip.outputStream.pipe(sink);
  zip.end();
  await done;
  const path = join(tmpdir(), `ingestion-service-${randomUUID()}.zip`);
  await writeFile(path, Buffer.concat(chunks));
  return path;
}

describe('ingestion service', () => {
  let prisma: PrismaService;
  let storage: ObjectStorageService;
  let ingestion: IngestionService;
  let ownerId: string;
  let courseId: string;
  let uploadId: string;
  let fixturePath: string;
  const bundles = new Map<string, Buffer>();

  beforeAll(async () => {
    prisma = new PrismaService(configuration());
    await prisma.onModuleInit();
    storage = new ObjectStorageService(configuration());
    ingestion = new IngestionService(prisma, storage, configuration());
    fixturePath = await archive();
    vi.spyOn(storage, 'downloadRawUpload').mockImplementation((_, destination) =>
      copyFile(fixturePath, destination).then(() => undefined),
    );
    vi.spyOn(storage, 'putSourceBundle').mockImplementation((key, body) => {
      bundles.set(key, body);
      return Promise.resolve();
    });

    const auth = new AuthService(prisma, configuration());
    const courses = new CourseService(prisma);
    const owner = await auth.register(
      {
        email: `ingestion-owner-${randomUUID()}@integration.test`,
        displayName: 'Ingestion owner',
        password: 'correct-horse-battery-staple',
      },
      {},
    );
    ownerId = owner.user.id;
    const course = await courses.createCourse(ownerId, { name: 'Ingestion integration' });
    courseId = course.id;
    const assignment = await courses.createAssignment(ownerId, course.id, {
      name: 'TypeScript batch',
      language: ProgrammingLanguage.TYPESCRIPT,
      rawRetentionDays: 7,
    });
    const bytes = await import('node:fs/promises').then(({ stat }) => stat(fixturePath));
    const checksum = createHash('sha256')
      .update(await import('node:fs/promises').then(({ readFile }) => readFile(fixturePath)))
      .digest('hex');
    const upload = await prisma.client.uploadSession.create({
      data: {
        assignmentId: assignment.id,
        status: UploadStatus.COMPLETED,
        originalName: 'batch.zip',
        archiveObjectKey: 'fixture/archive.zip',
        archiveChecksum: checksum,
        expectedBytes: BigInt(bytes.size),
        uploadedBytes: BigInt(bytes.size),
        expiresAt: new Date(Date.now() + 86_400_000),
      },
    });
    uploadId = upload.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.client.course.delete({ where: { id: courseId } });
    await prisma.client.user.delete({ where: { id: ownerId } });
    storage.onModuleDestroy();
    await prisma.onModuleDestroy();
    await rm(fixturePath, { force: true });
  });

  it('scans, previews, applies overrides, and creates versioned source bundles', async () => {
    const scanned = await ingestion.start(ownerId, uploadId, {});
    expect(scanned.status).toBe(IngestionStatus.READY_FOR_REVIEW);
    const preview = scanned.preview as IngestionPreview;
    expect(preview.submissions.map((submission) => submission.key)).toEqual(['alice', 'bob']);
    expect(preview.totals).toMatchObject({ acceptedFiles: 4, excludedFiles: 1 });

    const remove = vi.spyOn(storage, 'deleteRawUpload').mockImplementation(async () => {
      const manifest = await prisma.client.ingestionManifest.findUniqueOrThrow({
        where: { id: scanned.id },
      });
      expect(manifest.status).toBe(IngestionStatus.READY_FOR_ANALYSIS);
      expect(bundles.size).toBe(3);
    });
    remove.mockRejectedValueOnce(new Error('Temporary storage failure'));
    const helper = preview.files.find((file) => file.archivePath.endsWith('helper.ts'));
    expect(helper).toBeDefined();
    const confirmed = await ingestion.confirm(ownerId, scanned.id, {
      overrides: [{ archivePath: helper?.archivePath ?? '', included: false }],
    });
    expect(confirmed.status).toBe(IngestionStatus.READY_FOR_ANALYSIS);
    expect(confirmed.acceptedFiles).toBe(3);
    expect(confirmed.starterTemplateKey).toMatch(/\/starter\/.+\.json\.gz$/);
    expect(bundles.size).toBe(3);
    expect(remove).toHaveBeenCalledExactlyOnceWith('fixture/archive.zip');
    const pendingCleanup = await prisma.client.uploadSession.findUniqueOrThrow({
      where: { id: uploadId },
    });
    expect(pendingCleanup.archiveObjectKey).toBe('fixture/archive.zip');
    expect(pendingCleanup.rawCleanupRequestedAt).toBeInstanceOf(Date);

    const submissions = await prisma.client.submission.findMany({
      where: { assignmentId: scanned.assignmentId },
      include: { files: true },
      orderBy: { externalKey: 'asc' },
    });
    expect(submissions.map((submission) => submission.externalKey)).toEqual(['alice', 'bob']);
    expect(submissions.flatMap((submission) => submission.files)).toHaveLength(2);
    expect(
      submissions.every((submission) => submission.sourceBundleKey?.endsWith('.json.gz')),
    ).toBe(true);

    await ingestion.confirm(ownerId, scanned.id, {});
    expect(remove).toHaveBeenCalledTimes(2);
    expect(
      await prisma.client.uploadSession.findUniqueOrThrow({ where: { id: uploadId } }),
    ).toMatchObject({ archiveObjectKey: null, rawCleanupRequestedAt: null });

    const repeated = await ingestion.start(ownerId, uploadId, {});
    expect(repeated.id).toBe(scanned.id);
  });
});
