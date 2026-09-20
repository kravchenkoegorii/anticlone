import { randomUUID } from 'node:crypto';

import { CourseRole, UploadStatus } from '@antiplagiarism/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  PayloadTooLargeException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import {
  ObjectStorageService,
  type StoredUploadPart,
} from '../infrastructure/object-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import type { CompleteUploadDto, CreateUploadDto, PresignPartsDto } from './upload.dto.js';

const activeStatuses: UploadStatus[] = [
  UploadStatus.CREATED,
  UploadStatus.UPLOADING,
  UploadStatus.VERIFYING,
];
const instructorRoles = [CourseRole.OWNER, CourseRole.INSTRUCTOR];

@Injectable()
export class UploadService implements OnModuleInit, OnModuleDestroy {
  private readonly partSize: number;
  private readonly maxArchiveBytes: number;
  private readonly sessionTtlSeconds: number;
  private readonly urlTtlSeconds: number;
  private readonly maxActivePerUser: number;
  private cleanupTimer?: NodeJS.Timeout;

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(ObjectStorageService) private readonly storage: ObjectStorageService,
    @Inject(ConfigService) config: ConfigService,
  ) {
    this.partSize = config.getOrThrow<number>('UPLOAD_PART_SIZE_BYTES');
    this.maxArchiveBytes = config.getOrThrow<number>('UPLOAD_MAX_ARCHIVE_BYTES');
    this.sessionTtlSeconds = config.getOrThrow<number>('UPLOAD_SESSION_TTL_SECONDS');
    this.urlTtlSeconds = config.getOrThrow<number>('UPLOAD_URL_TTL_SECONDS');
    this.maxActivePerUser = config.getOrThrow<number>('UPLOAD_MAX_ACTIVE_PER_USER');
  }

  async onModuleInit(): Promise<void> {
    await this.cleanupExpired();
    this.cleanupTimer = setInterval(
      () => {
        void this.cleanupExpired().catch(() => undefined);
      },
      15 * 60 * 1_000,
    );
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer !== undefined) clearInterval(this.cleanupTimer);
  }

  async create(userId: string, assignmentId: string, dto: CreateUploadDto, requestId?: string) {
    if (dto.expectedBytes > this.maxArchiveBytes) {
      throw new PayloadTooLargeException(
        `ZIP archives are limited to ${String(this.maxArchiveBytes)} bytes.`,
      );
    }
    await this.requireAssignmentInstructor(userId, assignmentId);
    await this.cleanupExpired();
    const activeCount = await this.prisma.client.uploadSession.count({
      where: {
        status: { in: activeStatuses },
        assignment: { course: { members: { some: { userId } } } },
      },
    });
    if (activeCount >= this.maxActivePerUser) {
      throw new ConflictException(
        'Too many active uploads. Complete or cancel an existing upload.',
      );
    }

    const id = randomUUID();
    const objectKey = `assignments/${assignmentId}/uploads/${id}/archive.zip`;
    const uploadId = await this.storage.createMultipartUpload(objectKey);
    try {
      const session = await this.prisma.client.$transaction(async (transaction) => {
        const created = await transaction.uploadSession.create({
          data: {
            id,
            assignmentId,
            status: UploadStatus.UPLOADING,
            originalName: dto.originalName,
            archiveObjectKey: objectKey,
            storageUploadId: uploadId,
            expectedBytes: BigInt(dto.expectedBytes),
            expiresAt: new Date(Date.now() + this.sessionTtlSeconds * 1_000),
          },
        });
        await transaction.auditEvent.create({
          data: this.audit(userId, 'upload.create', 'UploadSession', id, requestId),
        });
        return created;
      });
      return this.view(session, []);
    } catch (error) {
      await this.storage.abortMultipartUpload(objectKey, uploadId).catch(() => undefined);
      throw error;
    }
  }

  async get(userId: string, uploadSessionId: string) {
    let session = await this.requireSessionInstructor(userId, uploadSessionId);
    if (session.expiresAt <= new Date() && activeStatuses.includes(session.status)) {
      await this.cancel(userId, uploadSessionId);
      session = await this.requireSessionInstructor(userId, uploadSessionId);
    }
    const parts =
      session.status === UploadStatus.COMPLETED || session.status === UploadStatus.CANCELED
        ? session.parts.map(this.storedPart)
        : await this.listProviderParts(session);
    return this.view(session, parts);
  }

  async presign(userId: string, uploadSessionId: string, dto: PresignPartsDto) {
    const session = await this.requireSessionInstructor(userId, uploadSessionId);
    this.requireUploadable(session);
    const partCount = this.expectedPartCount(session.expectedBytes);
    const uniqueParts = new Set(dto.parts.map((part) => part.partNumber));
    if (uniqueParts.size !== dto.parts.length)
      throw new BadRequestException('Part numbers must be unique.');
    if (dto.parts.some((part) => part.partNumber > partCount)) {
      throw new BadRequestException('A requested part is outside the archive size.');
    }
    const objectKey = this.required(session.archiveObjectKey, 'archive object key');
    const uploadId = this.required(session.storageUploadId, 'storage upload ID');
    const expiresAt = new Date(Date.now() + this.urlTtlSeconds * 1_000).toISOString();
    const parts = await Promise.all(
      dto.parts.map(async (part) => ({
        partNumber: part.partNumber,
        checksum: part.checksum,
        url: await this.storage.presignUploadPart(
          objectKey,
          uploadId,
          part.partNumber,
          part.checksum,
          this.urlTtlSeconds,
        ),
      })),
    );
    return { expiresAt, parts };
  }

  async complete(
    userId: string,
    uploadSessionId: string,
    dto: CompleteUploadDto,
    requestId?: string,
  ) {
    let session = await this.requireSessionInstructor(userId, uploadSessionId);
    if (session.status === UploadStatus.COMPLETED)
      return this.view(session, session.parts.map(this.storedPart));
    if (session.status === UploadStatus.CANCELED || session.status === UploadStatus.FAILED) {
      throw new ConflictException('This upload can no longer be completed.');
    }
    if (session.expiresAt <= new Date()) {
      await this.cancel(userId, uploadSessionId, requestId);
      throw new ConflictException('The upload session has expired.');
    }

    const objectKey = this.required(session.archiveObjectKey, 'archive object key');
    const objectSize = await this.storage.objectSize(objectKey);
    if (objectSize === undefined) {
      const verifiedParts = await this.verifyParts(session.expectedBytes, objectKey, session, dto);
      const claimed = await this.prisma.client.uploadSession.updateMany({
        where: {
          id: uploadSessionId,
          status: { in: [UploadStatus.CREATED, UploadStatus.UPLOADING] },
        },
        data: { status: UploadStatus.VERIFYING },
      });
      if (claimed.count !== 1)
        throw new ConflictException('Upload completion is already in progress.');
      await this.storage.completeMultipartUpload(
        objectKey,
        this.required(session.storageUploadId, 'storage upload ID'),
        verifiedParts,
      );
      session = await this.requireSessionInstructor(userId, uploadSessionId);
    }

    return this.verifyCompletedObject(userId, session, dto.parts, requestId);
  }

  async cancel(userId: string, uploadSessionId: string, requestId?: string) {
    const session = await this.requireSessionInstructor(userId, uploadSessionId);
    if (session.status === UploadStatus.CANCELED) return this.view(session, []);
    if (session.status === UploadStatus.COMPLETED) {
      throw new ConflictException('A completed upload cannot be canceled.');
    }
    const objectKey = this.required(session.archiveObjectKey, 'archive object key');
    const uploadId = this.required(session.storageUploadId, 'storage upload ID');
    await this.storage.abortMultipartUpload(objectKey, uploadId).catch((error: unknown) => {
      if (!this.storage.isMissingUpload(error)) throw error;
    });
    const canceled = await this.prisma.client.$transaction(async (transaction) => {
      const updated = await transaction.uploadSession.update({
        where: { id: uploadSessionId },
        data: { status: UploadStatus.CANCELED },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'upload.cancel', 'UploadSession', uploadSessionId, requestId),
      });
      return updated;
    });
    return this.view(canceled, []);
  }

  private async verifyParts(
    expectedBytes: bigint,
    objectKey: string,
    session: { storageUploadId: string | null },
    dto: CompleteUploadDto,
  ): Promise<StoredUploadPart[]> {
    const partCount = this.expectedPartCount(expectedBytes);
    if (dto.parts.length !== partCount) throw new BadRequestException('The upload is incomplete.');
    const requested = new Map(dto.parts.map((part) => [part.partNumber, part]));
    if (requested.size !== partCount) throw new BadRequestException('Part numbers must be unique.');
    const stored = await this.storage.listUploadParts(
      objectKey,
      this.required(session.storageUploadId, 'storage upload ID'),
    );
    if (stored.length !== partCount) throw new BadRequestException('The upload is incomplete.');
    for (let partNumber = 1; partNumber <= partCount; partNumber += 1) {
      const actual = stored[partNumber - 1];
      const provided = requested.get(partNumber);
      if (actual === undefined || provided === undefined || actual.partNumber !== partNumber) {
        throw new BadRequestException('The upload is incomplete.');
      }
      const expectedPartBytes = this.expectedPartBytes(expectedBytes, partNumber, partCount);
      if (
        actual.sizeBytes !== expectedPartBytes ||
        provided.sizeBytes !== expectedPartBytes ||
        this.normalizeEtag(actual.etag) !== this.normalizeEtag(provided.etag) ||
        (actual.checksum !== undefined && actual.checksum !== provided.checksum)
      ) {
        throw new BadRequestException(`Part ${String(partNumber)} failed verification.`);
      }
    }
    return stored;
  }

  private async verifyCompletedObject(
    userId: string,
    session: Awaited<ReturnType<UploadService['requireSessionInstructor']>>,
    submittedParts: CompleteUploadDto['parts'],
    requestId?: string,
  ) {
    const objectKey = this.required(session.archiveObjectKey, 'archive object key');
    const size = await this.storage.objectSize(objectKey);
    if (size !== Number(session.expectedBytes)) {
      throw new BadRequestException('The completed object size does not match the declared size.');
    }
    const archiveChecksum = await this.storage.sha256(objectKey);
    const completed = await this.prisma.client.$transaction(async (transaction) => {
      await transaction.uploadPart.deleteMany({ where: { uploadSessionId: session.id } });
      await transaction.uploadPart.createMany({
        data: submittedParts.map((part) => ({
          uploadSessionId: session.id,
          partNumber: part.partNumber,
          sizeBytes: BigInt(part.sizeBytes),
          checksum: part.checksum,
          storageEtag: this.normalizeEtag(part.etag),
        })),
      });
      const updated = await transaction.uploadSession.update({
        where: { id: session.id },
        data: {
          status: UploadStatus.COMPLETED,
          uploadedBytes: session.expectedBytes,
          archiveChecksum,
        },
        include: { parts: { orderBy: { partNumber: 'asc' } } },
      });
      await transaction.auditEvent.create({
        data: this.audit(userId, 'upload.complete', 'UploadSession', session.id, requestId),
      });
      return updated;
    });
    return this.view(completed, completed.parts.map(this.storedPart));
  }

  private async listProviderParts(session: {
    archiveObjectKey: string | null;
    storageUploadId: string | null;
  }): Promise<StoredUploadPart[]> {
    try {
      return await this.storage.listUploadParts(
        this.required(session.archiveObjectKey, 'archive object key'),
        this.required(session.storageUploadId, 'storage upload ID'),
      );
    } catch (error) {
      if (this.storage.isMissingUpload(error)) return [];
      throw error;
    }
  }

  private async cleanupExpired(): Promise<void> {
    const sessions = await this.prisma.client.uploadSession.findMany({
      where: { status: { in: activeStatuses }, expiresAt: { lte: new Date() } },
      take: 100,
    });
    for (const session of sessions) {
      if (session.archiveObjectKey !== null && session.storageUploadId !== null) {
        await this.storage
          .abortMultipartUpload(session.archiveObjectKey, session.storageUploadId)
          .catch(() => undefined);
      }
      await this.prisma.client.uploadSession.updateMany({
        where: { id: session.id, status: { in: activeStatuses } },
        data: { status: UploadStatus.CANCELED },
      });
    }
  }

  private requireUploadable(session: { status: UploadStatus; expiresAt: Date }): void {
    if (session.status !== UploadStatus.CREATED && session.status !== UploadStatus.UPLOADING) {
      throw new ConflictException('This upload does not accept more parts.');
    }
    if (session.expiresAt <= new Date())
      throw new ConflictException('The upload session has expired.');
  }

  private requireAssignmentInstructor(userId: string, assignmentId: string) {
    return this.prisma.client.assignment
      .findFirst({
        where: {
          id: assignmentId,
          course: { members: { some: { userId, role: { in: instructorRoles } } } },
        },
      })
      .then((assignment) => {
        if (assignment === null) throw new NotFoundException('Assignment was not found.');
        return assignment;
      });
  }

  private requireSessionInstructor(userId: string, uploadSessionId: string) {
    return this.prisma.client.uploadSession
      .findFirst({
        where: {
          id: uploadSessionId,
          assignment: { course: { members: { some: { userId, role: { in: instructorRoles } } } } },
        },
        include: { parts: { orderBy: { partNumber: 'asc' } } },
      })
      .then((session) => {
        if (session === null) throw new NotFoundException('Upload session was not found.');
        return session;
      });
  }

  private expectedPartCount(bytes: bigint): number {
    return Math.ceil(Number(bytes) / this.partSize);
  }

  private expectedPartBytes(bytes: bigint, partNumber: number, partCount: number): number {
    return partNumber === partCount
      ? Number(bytes) - this.partSize * (partCount - 1)
      : this.partSize;
  }

  private normalizeEtag(etag: string): string {
    return etag.replaceAll('"', '').trim();
  }

  private required(value: string | null, label: string): string {
    if (value === null) throw new ConflictException(`Upload session is missing its ${label}.`);
    return value;
  }

  private readonly storedPart = (part: {
    partNumber: number;
    storageEtag?: string;
    etag?: string;
    sizeBytes: bigint | number;
    checksum?: string;
  }): StoredUploadPart => ({
    partNumber: part.partNumber,
    etag: part.storageEtag ?? part.etag ?? '',
    sizeBytes: Number(part.sizeBytes),
    ...(part.checksum === undefined ? {} : { checksum: part.checksum }),
  });

  private view(
    session: {
      id: string;
      assignmentId: string;
      status: UploadStatus;
      originalName: string;
      expectedBytes: bigint;
      uploadedBytes: bigint;
      archiveChecksum: string | null;
      expiresAt: Date;
      createdAt: Date;
      updatedAt: Date;
    },
    parts: StoredUploadPart[],
  ) {
    return {
      id: session.id,
      assignmentId: session.assignmentId,
      status: session.status,
      originalName: session.originalName,
      expectedBytes: Number(session.expectedBytes),
      uploadedBytes:
        parts.length === 0
          ? Number(session.uploadedBytes)
          : parts.reduce((total, part) => total + part.sizeBytes, 0),
      partSizeBytes: this.partSize,
      partCount: this.expectedPartCount(session.expectedBytes),
      parts,
      archiveChecksum: session.archiveChecksum,
      expiresAt: session.expiresAt.toISOString(),
      createdAt: session.createdAt.toISOString(),
      updatedAt: session.updatedAt.toISOString(),
    };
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
