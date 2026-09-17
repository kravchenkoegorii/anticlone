import { HeadBucketCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class ObjectStorageService implements OnModuleDestroy {
  readonly buckets: Readonly<{
    rawUploads: string;
    sourceBundles: string;
    analysisArtifacts: string;
    reports: string;
  }>;

  private readonly client: S3Client;

  constructor(@Inject(ConfigService) config: ConfigService) {
    const endpoint = new URL(config.getOrThrow<string>('S3_ENDPOINT'));
    this.buckets = Object.freeze({
      rawUploads: config.getOrThrow<string>('S3_RAW_UPLOADS_BUCKET'),
      sourceBundles: config.getOrThrow<string>('S3_SOURCE_BUNDLES_BUCKET'),
      analysisArtifacts: config.getOrThrow<string>('S3_ANALYSIS_ARTIFACTS_BUCKET'),
      reports: config.getOrThrow<string>('S3_REPORTS_BUCKET'),
    });
    this.client = new S3Client({
      endpoint: endpoint.toString(),
      region: config.getOrThrow<string>('S3_REGION'),
      forcePathStyle: true,
      credentials: {
        accessKeyId: config.getOrThrow<string>('S3_ACCESS_KEY'),
        secretAccessKey: config.getOrThrow<string>('S3_SECRET_KEY'),
      },
    });
  }

  onModuleDestroy(): void {
    this.client.destroy();
  }

  async ping(): Promise<void> {
    await Promise.all(
      Object.values(this.buckets).map((bucket) =>
        this.client.send(new HeadBucketCommand({ Bucket: bucket })),
      ),
    );
  }
}
