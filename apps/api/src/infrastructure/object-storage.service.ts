import { createHash } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { gunzipSync } from 'node:zlib';

import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface StoredUploadPart {
  partNumber: number;
  etag: string;
  sizeBytes: number;
  checksum?: string;
}

export interface DecodedSourceBundle {
  submissionKey: string;
  files: { path: string; content: string }[];
}

@Injectable()
export class ObjectStorageService implements OnModuleDestroy {
  readonly buckets: Readonly<{
    rawUploads: string;
    sourceBundles: string;
    analysisArtifacts: string;
    reports: string;
  }>;

  private readonly internalClient: S3Client;
  private readonly publicClient: S3Client;
  private readonly maxSourceBundleBytes: number;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.maxSourceBundleBytes =
      config.get<number>('SOURCE_BUNDLE_MAX_UNCOMPRESSED_BYTES') ?? 100_663_296;
    const clientConfiguration = {
      region: config.getOrThrow<string>('S3_REGION'),
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY'),
        secretAccessKey: config.getOrThrow<string>('S3_SECRET_KEY'),
      },
    };
    this.buckets = Object.freeze({
      rawUploads: config.getOrThrow<string>('S3_RAW_UPLOADS_BUCKET'),
      sourceBundles: config.getOrThrow<string>('S3_SOURCE_BUNDLES_BUCKET'),
      analysisArtifacts: config.getOrThrow<string>('S3_ANALYSIS_ARTIFACTS_BUCKET'),
      reports: config.getOrThrow<string>('S3_REPORTS_BUCKET'),
    });
    this.internalClient = new S3Client({
      ...clientConfiguration,
      endpoint: config.getOrThrow<string>('S3_ENDPOINT'),
    });
    this.publicClient = new S3Client({
      ...clientConfiguration,
      endpoint: config.getOrThrow<string>('S3_PUBLIC_ENDPOINT'),
    });
  }

  onModuleDestroy(): void {
    this.internalClient.destroy();
    this.publicClient.destroy();
  }

  async ping(): Promise<void> {
    await Promise.all(
      Object.values(this.buckets).map((bucket) =>
        this.internalClient.send(new HeadBucketCommand({ Bucket: bucket })),
      ),
    );
  }

  async createMultipartUpload(objectKey: string): Promise<string> {
    const result = await this.internalClient.send(
      new CreateMultipartUploadCommand({
        Bucket: this.buckets.rawUploads,
        Key: objectKey,
        ContentType: 'application/zip',
      }),
    );
    if (result.UploadId === undefined)
      throw new Error('Object storage did not return an upload ID.');
    return result.UploadId;
  }

  presignUploadPart(
    objectKey: string,
    uploadId: string,
    partNumber: number,
    checksum: string,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.buckets.rawUploads,
        Key: objectKey,
        UploadId: uploadId,
        PartNumber: partNumber,
        ChecksumSHA256: checksum,
      }),
      { expiresIn },
    );
  }

  async listUploadParts(objectKey: string, uploadId: string): Promise<StoredUploadPart[]> {
    const parts: StoredUploadPart[] = [];
    let marker: string | undefined;
    do {
      const page = await this.internalClient.send(
        new ListPartsCommand({
          Bucket: this.buckets.rawUploads,
          Key: objectKey,
          UploadId: uploadId,
          ...(marker === undefined ? {} : { PartNumberMarker: marker }),
        }),
      );
      for (const part of page.Parts ?? []) {
        if (part.PartNumber === undefined || part.ETag === undefined || part.Size === undefined)
          continue;
        parts.push({
          partNumber: part.PartNumber,
          etag: part.ETag,
          sizeBytes: part.Size,
          ...(part.ChecksumSHA256 === undefined ? {} : { checksum: part.ChecksumSHA256 }),
        });
      }
      marker = page.IsTruncated ? page.NextPartNumberMarker : undefined;
    } while (marker !== undefined);
    return parts.sort((left, right) => left.partNumber - right.partNumber);
  }

  async completeMultipartUpload(
    objectKey: string,
    uploadId: string,
    parts: StoredUploadPart[],
  ): Promise<void> {
    await this.internalClient.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.buckets.rawUploads,
        Key: objectKey,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: parts.map((part) => ({ ETag: part.etag, PartNumber: part.partNumber })),
        },
      }),
    );
  }

  async abortMultipartUpload(objectKey: string, uploadId: string): Promise<void> {
    await this.internalClient.send(
      new AbortMultipartUploadCommand({
        Bucket: this.buckets.rawUploads,
        Key: objectKey,
        UploadId: uploadId,
      }),
    );
  }

  async objectSize(objectKey: string): Promise<number | undefined> {
    try {
      const result = await this.internalClient.send(
        new HeadObjectCommand({ Bucket: this.buckets.rawUploads, Key: objectKey }),
      );
      return result.ContentLength;
    } catch (error) {
      if (this.errorName(error) === 'NotFound' || this.errorName(error) === 'NoSuchKey') {
        return undefined;
      }
      throw error;
    }
  }

  async sha256(objectKey: string): Promise<string> {
    const result = await this.internalClient.send(
      new GetObjectCommand({ Bucket: this.buckets.rawUploads, Key: objectKey }),
    );
    if (result.Body === undefined) throw new Error('Object storage returned an empty body.');
    const digest = createHash('sha256');
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) digest.update(chunk);
    return digest.digest('hex');
  }

  async downloadRawUpload(objectKey: string, destinationPath: string): Promise<void> {
    const result = await this.internalClient.send(
      new GetObjectCommand({ Bucket: this.buckets.rawUploads, Key: objectKey }),
    );
    if (result.Body === undefined) throw new Error('Object storage returned an empty body.');
    await pipeline(result.Body as NodeJS.ReadableStream, createWriteStream(destinationPath));
  }

  async putSourceBundle(objectKey: string, body: Buffer): Promise<void> {
    await this.internalClient.send(
      new PutObjectCommand({
        Bucket: this.buckets.sourceBundles,
        Key: objectKey,
        Body: body,
        ContentType: 'application/gzip',
      }),
    );
  }

  async readSourceBundle(objectKey: string): Promise<DecodedSourceBundle> {
    const result = await this.internalClient.send(
      new GetObjectCommand({ Bucket: this.buckets.sourceBundles, Key: objectKey }),
    );
    if (result.Body === undefined) throw new Error('Source bundle is empty.');
    const chunks: Buffer[] = [];
    let compressedBytes = 0;
    for await (const chunk of result.Body as AsyncIterable<Uint8Array>) {
      const buffer = Buffer.from(chunk);
      compressedBytes += buffer.length;
      if (compressedBytes > this.maxSourceBundleBytes)
        throw new Error('Source bundle exceeds the configured size limit.');
      chunks.push(buffer);
    }
    const value = JSON.parse(
      gunzipSync(Buffer.concat(chunks), { maxOutputLength: this.maxSourceBundleBytes }).toString(
        'utf8',
      ),
    ) as {
      submissionKey?: unknown;
      files?: { path?: unknown; content?: unknown }[];
    };
    if (typeof value.submissionKey !== 'string' || !Array.isArray(value.files)) {
      throw new Error('Source bundle has an invalid format.');
    }
    const files = value.files.flatMap((file) => {
      if (typeof file.path !== 'string' || typeof file.content !== 'string') return [];
      return [{ path: file.path, content: Buffer.from(file.content, 'base64').toString('utf8') }];
    });
    return { submissionKey: value.submissionKey, files };
  }

  async deleteRawUpload(objectKey: string): Promise<void> {
    await this.deleteObject(this.buckets.rawUploads, objectKey);
  }

  async deleteSourceBundle(objectKey: string): Promise<void> {
    await this.deleteObject(this.buckets.sourceBundles, objectKey);
  }

  async deleteAnalysisArtifact(objectKey: string): Promise<void> {
    await this.deleteObject(this.buckets.analysisArtifacts, objectKey);
  }

  async deleteReport(objectKey: string): Promise<void> {
    await this.deleteObject(this.buckets.reports, objectKey);
  }

  isMissingUpload(error: unknown): boolean {
    return this.errorName(error) === 'NoSuchUpload';
  }

  private errorName(error: unknown): string | undefined {
    return typeof error === 'object' && error !== null && 'name' in error
      ? String(error.name)
      : undefined;
  }

  private async deleteObject(bucket: string, objectKey: string): Promise<void> {
    await this.internalClient.send(new DeleteObjectCommand({ Bucket: bucket, Key: objectKey }));
  }
}
