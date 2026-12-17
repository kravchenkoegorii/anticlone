import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

import { CourseRole, IngestionStatus, UploadStatus } from '@anticlone/database';
import type { Prisma } from '@anticlone/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import type { ConfirmIngestionDto, StartIngestionDto } from './ingestion.dto.js';
import {
  INGESTION_RULES_VERSION,
  IngestionArchiveError,
  type IngestionLimits,
  type IngestionPreview,
  type PreviewFile,
  readSelectedFiles,
  scanZip,
} from './zip-scanner.js';

const instructorRoles = [CourseRole.OWNER, CourseRole.INSTRUCTOR];

@Injectable()
export class IngestionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IngestionService.name);
  private readonly limits: IngestionLimits;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ObjectStorageService) private readonly storage: ObjectStorageService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.limits = {
      maxFiles: config.getOrThrow<number>('INGEST_MAX_FILES'),
      maxUncompressedBytes: config.getOrThrow<number>('INGEST_MAX_UNCOMPRESSED_BYTES'),
      maxSourceFileBytes: config.getOrThrow<number>('INGEST_MAX_SOURCE_FILE_BYTES'),
      maxDepth: config.getOrThrow<number>('INGEST_MAX_DEPTH'),
      maxCompressionRatio: config.getOrThrow<number>('INGEST_MAX_COMPRESSION_RATIO'),
    };
  }

  async onModuleInit(): Promise<void> {
    await this.cleanupRawArchives();
    this.cleanupTimer = setInterval(
      () => {
        void this.cleanupRawArchives().catch((error: unknown) => this.logger.warn(error));
      },
      60 * 60 * 1_000,
    );
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer !== undefined) clearInterval(this.cleanupTimer);
  }

  async start(userId: string, uploadSessionId: string, dto: StartIngestionDto, requestId?: string) {
    const upload = await this.requireUpload(userId, uploadSessionId);
    if (upload.status !== UploadStatus.COMPLETED || upload.archiveChecksum === null) {
      throw new ConflictException('The upload must be completed before it can be scanned.');
    }
    const previous = await this.prisma.client.ingestionManifest.findFirst({
      where: {
        uploadSessionId,
        archiveChecksum: upload.archiveChecksum,
        ...(upload.archiveObjectKey === null
          ? { status: { in: [IngestionStatus.READY_FOR_ANALYSIS, IngestionStatus.COMPLETED] } }
          : { rulesVersion: INGESTION_RULES_VERSION }),
      },
      orderBy: { attempt: 'desc' },
    });
    if (previous !== null && previous.status !== IngestionStatus.FAILED) return this.view(previous);
    if (upload.archiveObjectKey === null) {
      throw new ConflictException('The original ZIP is no longer available.');
    }

    const latest = await this.prisma.client.ingestionManifest.findFirst({
      where: { uploadSessionId },
      orderBy: { attempt: 'desc' },
      select: { attempt: true },
    });
    const manifest = await this.prisma.client.ingestionManifest.create({
      data: {
        assignmentId: upload.assignmentId,
        uploadSessionId,
        attempt: (latest?.attempt ?? 0) + 1,
        status: IngestionStatus.SCANNING,
        archiveChecksum: upload.archiveChecksum,
        rulesVersion: INGESTION_RULES_VERSION,
        startedAt: new Date(),
      },
    });

    try {
      const preview = await this.withArchive(this.required(upload.archiveObjectKey), (path) =>
        scanZip(path, upload.assignment.language, this.limits, dto.ignorePatterns),
      );
      const manifestChecksum = this.sha256(JSON.stringify(preview));
      const exclusions = preview.files.filter((file) => !file.included);
      const updated = await this.prisma.client.$transaction(async (transaction) => {
        if (exclusions.length > 0) {
          await transaction.excludedFile.createMany({
            data: exclusions.map((file) => ({
              ingestionManifestId: manifest.id,
              relativePath: file.archivePath,
              reasonCode: file.reasonCode ?? 'USER_EXCLUDED',
              sizeBytes: BigInt(file.sizeBytes),
            })),
          });
        }
        const result = await transaction.ingestionManifest.update({
          where: { id: manifest.id },
          data: {
            status: IngestionStatus.READY_FOR_REVIEW,
            manifestChecksum,
            structureMode: preview.structureMode,
            preview: preview as unknown as Prisma.InputJsonValue,
            acceptedFiles: preview.totals.acceptedFiles,
            excludedFiles: preview.totals.excludedFiles,
            totalBytes: BigInt(preview.totals.sourceBytes),
          },
        });
        await transaction.auditEvent.create({
          data: this.audit(userId, 'ingestion.scan', 'IngestionManifest', manifest.id, requestId),
        });
        return result;
      });
      return this.view(updated);
    } catch (error) {
      const archiveError =
        error instanceof IngestionArchiveError
          ? error
          : new IngestionArchiveError(
              'INGESTION_FAILED',
              error instanceof Error ? error.message : 'Ingestion failed.',
            );
      await this.prisma.client.ingestionManifest.update({
        where: { id: manifest.id },
        data: {
          status: IngestionStatus.FAILED,
          errorCode: archiveError.code,
          errorMessage: archiveError.message,
          completedAt: new Date(),
        },
      });
      throw new BadRequestException({ code: archiveError.code, message: archiveError.message });
    }
  }

  async get(userId: string, manifestId: string) {
    return this.view(await this.requireManifest(userId, manifestId));
  }

  async confirm(userId: string, manifestId: string, dto: ConfirmIngestionDto, requestId?: string) {
    let manifest = await this.requireManifest(userId, manifestId);
    if (
      manifest.status === IngestionStatus.READY_FOR_ANALYSIS ||
      manifest.status === IngestionStatus.COMPLETED
    ) {
      const upload = manifest.uploadSession;
      if (upload.rawCleanupRequestedAt !== null && upload.archiveObjectKey !== null) {
        await this.tryDeleteRawArchive(upload.id, upload.archiveObjectKey);
      }
      return this.view(manifest);
    }
    if (
      manifest.status !== IngestionStatus.READY_FOR_REVIEW &&
      manifest.status !== IngestionStatus.CONFIRMED
    ) {
      throw new ConflictException('This ingestion manifest is not ready for confirmation.');
    }
    const preview = this.parsePreview(manifest.preview);
    const overrides = new Map(
      (dto.overrides ?? []).map((item) => [item.archivePath, item.included]),
    );
    const previewPaths = new Set(preview.files.map((file) => file.archivePath));
    for (const archivePath of overrides.keys()) {
      if (!previewPaths.has(archivePath)) {
        throw new BadRequestException(`Unknown preview path: ${archivePath}`);
      }
    }
    const files = preview.files.map((file) => {
      const requested = overrides.get(file.archivePath);
      if (requested === true && file.checksum === null) {
        throw new BadRequestException(
          `Excluded file cannot be force-included: ${file.archivePath}`,
        );
      }
      return {
        ...file,
        included: requested ?? file.included,
        reasonCode: requested === false ? 'USER_EXCLUDED' : file.reasonCode,
      };
    });
    const selected = files.filter(
      (
        file,
      ): file is PreviewFile & { submissionKey: string; relativePath: string; checksum: string } =>
        file.included &&
        !file.starterTemplate &&
        file.submissionKey !== null &&
        file.relativePath !== null &&
        file.checksum !== null,
    );
    const starterFiles = files.filter(
      (file): file is PreviewFile & { relativePath: string; checksum: string } =>
        file.included &&
        file.starterTemplate &&
        file.relativePath !== null &&
        file.checksum !== null,
    );
    if (selected.length === 0)
      throw new BadRequestException('At least one source file must be included.');

    if (manifest.status === IngestionStatus.READY_FOR_REVIEW) {
      const claim = await this.prisma.client.ingestionManifest.updateMany({
        where: { id: manifest.id, status: IngestionStatus.READY_FOR_REVIEW },
        data: { status: IngestionStatus.CONFIRMED, confirmedAt: new Date() },
      });
      if (claim.count !== 1)
        throw new ConflictException('Manifest confirmation is already in progress.');
      manifest = await this.requireManifest(userId, manifestId);
    }

    const archiveObjectKey = this.required(manifest.uploadSession.archiveObjectKey);
    const bundled = await this.withArchive(archiveObjectKey, async (path) => {
      const contents = await readSelectedFiles(
        path,
        new Set([...selected, ...starterFiles].map((file) => file.archivePath)),
      );
      const bySubmission = new Map<string, typeof selected>();
      for (const file of selected) {
        const list = bySubmission.get(file.submissionKey) ?? [];
        list.push(file);
        bySubmission.set(file.submissionKey, list);
      }
      const result: {
        key: string;
        studentName: string;
        bundleKey: string;
        checksum: string;
        compressedBytes: number;
        files: typeof selected;
      }[] = [];
      for (const [key, submissionFiles] of [...bySubmission].sort(([left], [right]) =>
        left.localeCompare(right),
      )) {
        submissionFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
        const payload = JSON.stringify({
          formatVersion: 1,
          rulesVersion: INGESTION_RULES_VERSION,
          submissionKey: key,
          files: submissionFiles.map((file) => ({
            path: file.relativePath,
            checksum: file.checksum,
            encoding: file.encoding,
            content: this.requiredBuffer(contents.get(file.archivePath)).toString('base64'),
          })),
        });
        const checksum = this.sha256(payload);
        const body = gzipSync(payload, { level: 9 });
        const keyHash = this.sha256(key).slice(0, 16);
        const bundleKey = `assignments/${manifest.assignmentId}/submissions/${keyHash}/${checksum}.source-bundle.json.gz`;
        await this.storage.putSourceBundle(bundleKey, body);
        result.push({
          key,
          studentName: submissionFiles[0]?.studentName ?? key,
          bundleKey,
          checksum,
          compressedBytes: body.length,
          files: submissionFiles,
        });
      }
      let starter: { bundleKey: string; checksum: string; compressedBytes: number } | undefined;
      if (starterFiles.length > 0) {
        starterFiles.sort((left, right) => left.relativePath.localeCompare(right.relativePath));
        const payload = JSON.stringify({
          formatVersion: 1,
          rulesVersion: INGESTION_RULES_VERSION,
          starterTemplate: true,
          files: starterFiles.map((file) => ({
            path: file.relativePath,
            checksum: file.checksum,
            encoding: file.encoding,
            content: this.requiredBuffer(contents.get(file.archivePath)).toString('base64'),
          })),
        });
        const checksum = this.sha256(payload);
        const body = gzipSync(payload, { level: 9 });
        const bundleKey = `assignments/${manifest.assignmentId}/starter/${checksum}.source-bundle.json.gz`;
        await this.storage.putSourceBundle(bundleKey, body);
        starter = { bundleKey, checksum, compressedBytes: body.length };
      }
      return { submissions: result, starter };
    });

    const finalPreview: IngestionPreview = {
      ...preview,
      files,
      totals: {
        acceptedFiles: files.filter((file) => file.included).length,
        excludedFiles: files.filter((file) => !file.included).length,
        sourceBytes: files
          .filter((file) => file.included)
          .reduce((total, file) => total + file.sizeBytes, 0),
      },
    };
    const completed = await this.prisma.client.$transaction(async (transaction) => {
      for (const bundle of bundled.submissions) {
        const submission = await transaction.submission.upsert({
          where: {
            assignmentId_externalKey: {
              assignmentId: manifest.assignmentId,
              externalKey: bundle.key,
            },
          },
          create: {
            assignmentId: manifest.assignmentId,
            externalKey: bundle.key,
            studentName: bundle.studentName,
            sourceBundleKey: bundle.bundleKey,
            sourceChecksum: bundle.checksum,
          },
          update: {
            studentName: bundle.studentName,
            sourceBundleKey: bundle.bundleKey,
            sourceChecksum: bundle.checksum,
          },
        });
        await transaction.sourceFile.deleteMany({ where: { submissionId: submission.id } });
        await transaction.sourceFile.createMany({
          data: bundle.files.map((file) => ({
            submissionId: submission.id,
            relativePath: file.relativePath,
            objectKey: `${bundle.bundleKey}#${file.relativePath}`,
            checksum: file.checksum,
            sizeBytes: BigInt(file.sizeBytes),
          })),
        });
      }
      await transaction.excludedFile.deleteMany({ where: { ingestionManifestId: manifest.id } });
      const excluded = files.filter((file) => !file.included);
      if (excluded.length > 0) {
        await transaction.excludedFile.createMany({
          data: excluded.map((file) => ({
            ingestionManifestId: manifest.id,
            relativePath: file.archivePath,
            reasonCode: file.reasonCode ?? 'USER_EXCLUDED',
            sizeBytes: BigInt(file.sizeBytes),
          })),
        });
      }
      const updated = await transaction.ingestionManifest.update({
        where: { id: manifest.id },
        data: {
          status: IngestionStatus.READY_FOR_ANALYSIS,
          preview: finalPreview as unknown as Prisma.InputJsonValue,
          manifestChecksum: this.sha256(JSON.stringify(finalPreview)),
          acceptedFiles: finalPreview.totals.acceptedFiles,
          excludedFiles: finalPreview.totals.excludedFiles,
          totalBytes: BigInt(finalPreview.totals.sourceBytes),
          sourceBundleBytes: BigInt(
            bundled.submissions.reduce((total, bundle) => total + bundle.compressedBytes, 0) +
              (bundled.starter?.compressedBytes ?? 0),
          ),
          starterTemplateKey: bundled.starter?.bundleKey ?? null,
          completedAt: new Date(),
        },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'ingestion.confirm', 'IngestionManifest', manifest.id, requestId),
      });
      await transaction.uploadSession.update({
        where: { id: manifest.uploadSessionId },
        data: { rawCleanupRequestedAt: new Date() },
      });
      return updated;
    });
    await this.tryDeleteRawArchive(manifest.uploadSessionId, archiveObjectKey);
    return this.view(completed);
  }

  private async withArchive<T>(
    objectKey: string,
    operation: (path: string) => Promise<T>,
  ): Promise<T> {
    const directory = await mkdtemp(join(tmpdir(), 'anticlone-ingest-'));
    const path = join(directory, 'archive.zip');
    try {
      await this.storage.downloadRawUpload(objectKey, path);
      return await operation(path);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }

  private async tryDeleteRawArchive(uploadId: string, archiveObjectKey: string): Promise<void> {
    try {
      await this.storage.deleteRawUpload(archiveObjectKey);
      await this.prisma.client.uploadSession.updateMany({
        where: { id: uploadId, archiveObjectKey },
        data: { archiveObjectKey: null, rawCleanupRequestedAt: null },
      });
    } catch (error) {
      this.logger.warn(`Raw upload cleanup will be retried for ${uploadId}`, error);
    }
  }

  private async cleanupRawArchives(): Promise<void> {
    const pending = await this.prisma.client.uploadSession.findMany({
      where: { rawCleanupRequestedAt: { not: null }, archiveObjectKey: { not: null } },
      select: { id: true, archiveObjectKey: true },
      orderBy: { rawCleanupRequestedAt: 'asc' },
      take: 100,
    });
    for (const upload of pending) {
      if (upload.archiveObjectKey !== null) {
        await this.tryDeleteRawArchive(upload.id, upload.archiveObjectKey);
      }
    }

    const manifests = await this.prisma.client.ingestionManifest.findMany({
      where: {
        status: { in: [IngestionStatus.READY_FOR_ANALYSIS, IngestionStatus.COMPLETED] },
        completedAt: { not: null },
        uploadSession: { archiveObjectKey: { not: null }, rawCleanupRequestedAt: null },
      },
      include: { assignment: { select: { rawRetentionDays: true } }, uploadSession: true },
      orderBy: { completedAt: 'asc' },
      take: 100,
    });
    const handled = new Set<string>();
    for (const manifest of manifests) {
      if (handled.has(manifest.uploadSessionId) || manifest.completedAt === null) continue;
      const expiresAt =
        manifest.completedAt.getTime() + manifest.assignment.rawRetentionDays * 86_400_000;
      if (expiresAt > Date.now() || manifest.uploadSession.archiveObjectKey === null) continue;
      await this.tryDeleteRawArchive(
        manifest.uploadSessionId,
        manifest.uploadSession.archiveObjectKey,
      );
      handled.add(manifest.uploadSessionId);
    }
  }

  private requireUpload(userId: string, uploadSessionId: string) {
    return this.prisma.client.uploadSession
      .findFirst({
        where: {
          id: uploadSessionId,
          assignment: { course: { members: { some: { userId, role: { in: instructorRoles } } } } },
        },
        include: { assignment: true },
      })
      .then((upload) => {
        if (upload === null) throw new NotFoundException('Upload session was not found.');
        return upload;
      });
  }

  private requireManifest(userId: string, manifestId: string) {
    return this.prisma.client.ingestionManifest
      .findFirst({
        where: {
          id: manifestId,
          assignment: { course: { members: { some: { userId, role: { in: instructorRoles } } } } },
        },
        include: { uploadSession: true },
      })
      .then((manifest) => {
        if (manifest === null) throw new NotFoundException('Ingestion manifest was not found.');
        return manifest;
      });
  }

  private parsePreview(value: unknown): IngestionPreview {
    if (value === null || typeof value !== 'object')
      throw new ConflictException('Manifest preview is missing.');
    return value as IngestionPreview;
  }

  private view(manifest: {
    id: string;
    assignmentId: string;
    uploadSessionId: string;
    status: IngestionStatus;
    attempt: number;
    rulesVersion: string;
    structureMode: string | null;
    manifestChecksum: string | null;
    acceptedFiles: number;
    excludedFiles: number;
    totalBytes: bigint;
    sourceBundleBytes: bigint;
    starterTemplateKey: string | null;
    preview: unknown;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: Date;
    updatedAt: Date;
    confirmedAt: Date | null;
    completedAt: Date | null;
  }) {
    return {
      ...manifest,
      totalBytes: Number(manifest.totalBytes),
      sourceBundleBytes: Number(manifest.sourceBundleBytes),
      createdAt: manifest.createdAt.toISOString(),
      updatedAt: manifest.updatedAt.toISOString(),
      confirmedAt: manifest.confirmedAt?.toISOString() ?? null,
      completedAt: manifest.completedAt?.toISOString() ?? null,
    };
  }

  private sha256(value: string | Buffer): string {
    return createHash('sha256').update(value).digest('hex');
  }

  private required(value: string | null): string {
    if (value === null) throw new ConflictException('The raw archive is unavailable.');
    return value;
  }

  private requiredBuffer(value: Buffer | undefined): Buffer {
    if (value === undefined)
      throw new IngestionArchiveError('MISSING_ENTRY', 'An accepted archive entry is missing.');
    return value;
  }

  private audit(
    actorUserId: string,
    action: string,
    resourceType: string,
    resourceId: string,
    requestId?: string,
  ) {
    const uuidPattern =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    return {
      actorUserId,
      action,
      resourceType,
      resourceId,
      requestId: requestId !== undefined && uuidPattern.test(requestId) ? requestId : null,
    };
  }
}
