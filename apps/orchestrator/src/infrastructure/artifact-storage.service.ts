import { createHash } from 'node:crypto';
import { gunzipSync } from 'node:zlib';

import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { Inject, Injectable, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface AnalysisArtifact {
  schemaVersion: number;
  analyzerVersion: string;
  parserVersion: string;
  normalizationVersion: string;
  algorithm: string;
  algorithmVersion: string;
  representation: string;
  parameters?: Record<string, number>;
  candidateSearch?: { strategy: string; allPairs: number; candidatePairs: number };
  submissions: { submissionKey: string }[];
  comparisons: {
    leftSubmissionKey: string;
    rightSubmissionKey: string;
    score: number;
    truncated?: boolean;
    evidence: {
      kind?: 'shared-source-lines' | 'gst-tile';
      leftPath: string;
      rightPath: string;
      startLine: number;
      endLine: number;
      rightStartLine?: number;
      rightEndLine?: number;
      leftStartOffset?: number;
      leftEndOffset?: number;
      rightStartOffset?: number;
      rightEndOffset?: number;
      leftStartToken?: number;
      rightStartToken?: number;
      tokenLength?: number;
    }[];
  }[];
}

type ArtifactComparison = AnalysisArtifact['comparisons'][number];
type StoredArtifact = Omit<AnalysisArtifact, 'comparisons'> & {
  comparisons: (Omit<ArtifactComparison, 'evidence'> & {
    evidence?: ArtifactComparison['evidence'] | null;
  })[];
};

@Injectable()
export class ArtifactStorageService implements OnModuleDestroy {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(@Inject(ConfigService) config: ConfigService) {
    this.bucket = config.getOrThrow<string>('S3_ANALYSIS_ARTIFACTS_BUCKET');
    this.client = new S3Client({
      endpoint: config.getOrThrow<string>('S3_ENDPOINT'),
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

  async readAnalysisArtifact(objectKey: string): Promise<{
    artifact: AnalysisArtifact;
    checksum: string;
    compressedBytes: bigint;
  }> {
    const response = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: objectKey }),
    );
    if (response.Body === undefined) throw new Error('Analysis artifact has no body.');
    const compressed = Buffer.from(await response.Body.transformToByteArray());
    const decoded = JSON.parse(gunzipSync(compressed).toString('utf8')) as StoredArtifact;
    if (
      decoded.schemaVersion !== 1 ||
      typeof decoded.algorithm !== 'string' ||
      decoded.algorithm === '' ||
      !Array.isArray(decoded.comparisons)
    ) {
      throw new Error('Analysis artifact has an unsupported format.');
    }
    return {
      artifact: {
        ...decoded,
        comparisons: decoded.comparisons.map((comparison) => ({
          ...comparison,
          evidence: comparison.evidence ?? [],
        })),
      },
      checksum: createHash('sha256').update(compressed).digest('hex'),
      compressedBytes: BigInt(compressed.length),
    };
  }
}
