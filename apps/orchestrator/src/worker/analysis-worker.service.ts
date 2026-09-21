import { hostname } from 'node:os';

import { AnalysisStage, type AnalysisEvent } from '@antiplagiarism/contracts';
import { AnalysisStatus, JobStatus, Prisma } from '@antiplagiarism/database';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job as BullJob, Queue, UnrecoverableError, Worker } from 'bullmq';
import { createClient, type RedisClientType } from 'redis';

import {
  ArtifactStorageService,
  type ExactHashArtifact,
} from '../infrastructure/artifact-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { AnalyzerClientService, mapLanguage } from './analyzer-client.service.js';
import { type AnalysisQueuePayload, redisConnection } from './analysis-queue.js';

class CanceledRunError extends Error {}

class AnalyzerRunError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

@Injectable()
export class AnalysisWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly connection: ReturnType<typeof redisConnection>;
  private readonly queueName: string;
  private readonly concurrency: number;
  private readonly workerId = `${hostname()}:${String(process.pid)}`;
  private readonly cancelSubscriber: RedisClientType;
  private readonly activeStreams = new Map<string, { requestId: string; cancel: () => void }>();
  private queue?: Queue<AnalysisQueuePayload>;
  private worker?: Worker<AnalysisQueuePayload>;
  private recoveryTimer?: NodeJS.Timeout;

  constructor(
    @Inject(ConfigService) config: ConfigService,
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(AnalyzerClientService) private readonly analyzer: AnalyzerClientService,
    @Inject(ArtifactStorageService) private readonly artifacts: ArtifactStorageService,
  ) {
    const redisUrl = config.getOrThrow<string>('REDIS_URL');
    this.connection = redisConnection(redisUrl);
    this.cancelSubscriber = createClient({ url: redisUrl });
    this.queueName = config.getOrThrow<string>('ANALYSIS_QUEUE_NAME');
    this.concurrency = config.getOrThrow<number>('ANALYSIS_QUEUE_CONCURRENCY');
  }

  async onModuleInit(): Promise<void> {
    await this.cancelSubscriber.connect();
    await this.cancelSubscriber.pSubscribe('analysis:cancel:*', (_message, channel) => {
      const runId = channel.slice('analysis:cancel:'.length);
      const active = this.activeStreams.get(runId);
      if (active !== undefined) {
        void this.analyzer.cancel(active.requestId, runId).catch(() => undefined);
        active.cancel();
      }
    });
    this.queue = new Queue<AnalysisQueuePayload>(this.queueName, {
      connection: this.connection,
      defaultJobOptions: {
        attempts: 3,
        backoff: { type: 'exponential', delay: 1_000 },
        removeOnComplete: 1_000,
        removeOnFail: 5_000,
      },
    });
    this.worker = new Worker<AnalysisQueuePayload>(this.queueName, (job) => this.process(job), {
      connection: this.connection,
      concurrency: this.concurrency,
    });
    await this.recoverQueuedJobs();
    this.recoveryTimer = setInterval(() => void this.recoverQueuedJobs(), 5_000);
    this.recoveryTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.recoveryTimer !== undefined) clearInterval(this.recoveryTimer);
    await this.worker?.close();
    await this.queue?.close();
    if (this.cancelSubscriber.isOpen) await this.cancelSubscriber.close();
  }

  private async process(queueJob: BullJob<AnalysisQueuePayload>): Promise<void> {
    const record = await this.prisma.client.algorithmJob.findUnique({
      where: { id: queueJob.data.algorithmJobId },
      include: {
        run: {
          include: {
            assignment: {
              include: {
                submissions: {
                  where: { sourceBundleKey: { not: null } },
                  orderBy: { id: 'asc' },
                },
              },
            },
          },
        },
      },
    });
    if (
      record === null ||
      record.status === JobStatus.SUCCEEDED ||
      record.status === JobStatus.CANCELED
    )
      return;

    const claimed = await this.prisma.client.algorithmJob.updateMany({
      where: { id: record.id, status: { in: [JobStatus.QUEUED, JobStatus.RETRYING] } },
      data: {
        status: JobStatus.RUNNING,
        attempt: queueJob.attemptsMade + 1,
        workerId: this.workerId,
        startedAt: new Date(),
        completedAt: null,
        errorCode: null,
        errorMessage: null,
      },
    });
    if (claimed.count === 0) return;

    await this.prisma.client.$transaction(async (transaction) => {
      await transaction.analysisRun.updateMany({
        where: { id: record.analysisRunId, status: AnalysisStatus.QUEUED },
        data: { status: AnalysisStatus.RUNNING, startedAt: new Date() },
      });
      await this.appendEvent(transaction, record.analysisRunId, 'job.status', {
        jobId: record.id,
        algorithm: record.algorithm,
        status: 'RUNNING',
        attempt: queueJob.attemptsMade + 1,
        workerId: this.workerId,
      });
    });

    const parameters = record.parameters as Record<string, unknown>;
    const sourceBundleObjectKeys = record.run.assignment.submissions
      .map((submission) => submission.sourceBundleKey)
      .filter((key): key is string => key !== null);
    const startedAt = Date.now();
    try {
      const stream = this.analyzer.run({
        requestId: record.requestId,
        runId: record.analysisRunId,
        assignmentId: record.run.assignmentId,
        language: mapLanguage(record.run.assignment.language),
        sourceBundleObjectKeys,
        representation:
          typeof parameters.representation === 'string' ? parameters.representation : 'tokens',
        resultObjectPrefix: `runs/${record.analysisRunId}/${record.id}`,
      });
      this.activeStreams.set(record.analysisRunId, {
        requestId: record.requestId,
        cancel: () => stream.cancel(),
      });
      let resultObjectKey = '';
      for await (const item of stream) {
        const event = item as AnalysisEvent;
        if (await this.wasCanceled(record.id)) {
          await this.analyzer.cancel(record.requestId, record.analysisRunId).catch(() => undefined);
          stream.cancel();
          throw new CanceledRunError('Analysis run was canceled.');
        }
        await this.recordProgress(record.id, record.analysisRunId, event);
        if (event.stage === AnalysisStage.FAILED) {
          throw new AnalyzerRunError(event.errorCode || 'ANALYZER_FAILED', event.message);
        }
        if (event.resultObjectKey !== '') resultObjectKey = event.resultObjectKey;
      }
      if (resultObjectKey === '') {
        throw new AnalyzerRunError(
          'ANALYZER_INCOMPLETE',
          'Analyzer stream ended without a result.',
        );
      }
      await this.persistResult(record.id, record.analysisRunId, resultObjectKey, startedAt);
    } catch (error) {
      if (error instanceof CanceledRunError || (await this.wasCanceled(record.id))) return;
      const attempts = queueJob.opts.attempts ?? 1;
      const retryable = this.retryable(error);
      const willRetry = retryable && queueJob.attemptsMade + 1 < attempts;
      await this.markFailure(record.id, record.analysisRunId, error, willRetry, startedAt);
      if (willRetry) throw error;
      throw new UnrecoverableError(error instanceof Error ? error.message : 'Analysis job failed.');
    } finally {
      this.activeStreams.delete(record.analysisRunId);
    }
  }

  private async recordProgress(jobId: string, runId: string, event: AnalysisEvent): Promise<void> {
    const progress = Math.max(0, Math.min(100, event.progressPercent));
    await this.prisma.client.$transaction(async (transaction) => {
      await transaction.algorithmJob.updateMany({
        where: { id: jobId, status: JobStatus.RUNNING },
        data: { progress },
      });
      await transaction.analysisRun.updateMany({
        where: { id: runId, status: AnalysisStatus.RUNNING },
        data: { progress },
      });
      await this.appendEvent(transaction, runId, 'progress', {
        jobId,
        stage: AnalysisStage[event.stage],
        progress,
        message: event.message,
        ...(event.errorCode === '' ? {} : { errorCode: event.errorCode }),
      });
    });
  }

  private async persistResult(
    jobId: string,
    runId: string,
    objectKey: string,
    startedAt: number,
  ): Promise<void> {
    const stored = await this.artifacts.readExactHash(objectKey);
    const submissions = await this.prisma.client.submission.findMany({
      where: { assignment: { analysisRuns: { some: { id: runId } } } },
      select: { id: true, externalKey: true },
    });
    const submissionIds = new Map(
      submissions.map((submission) => [submission.externalKey, submission.id]),
    );

    await this.prisma.client.$transaction(async (transaction) => {
      for (const comparison of stored.artifact.comparisons) {
        await this.persistComparison(
          transaction,
          runId,
          comparison,
          stored.artifact,
          submissionIds,
        );
      }
      const durationMs = Date.now() - startedAt;
      await transaction.algorithmJob.update({
        where: { id: jobId },
        data: {
          status: JobStatus.SUCCEEDED,
          progress: 100,
          parserVersion: stored.artifact.parserVersion,
          normalizationVersion: stored.artifact.normalizationVersion,
          resultObjectKey: objectKey,
          resultChecksum: stored.checksum,
          resultSizeBytes: stored.compressedBytes,
          durationMs,
          completedAt: new Date(),
        },
      });
      await transaction.analysisRun.update({
        where: { id: runId },
        data: { status: AnalysisStatus.COMPLETED, progress: 100, completedAt: new Date() },
      });
      await this.appendEvent(transaction, runId, 'result.available', {
        jobId,
        algorithm: 'EXACT_HASH',
        objectKey,
        checksum: stored.checksum,
        comparisonCount: stored.artifact.comparisons.length,
      });
      await this.appendEvent(transaction, runId, 'run.completed', {
        status: 'COMPLETED',
        progress: 100,
      });
    });
  }

  private async persistComparison(
    transaction: Prisma.TransactionClient,
    runId: string,
    comparison: ExactHashArtifact['comparisons'][number],
    artifact: ExactHashArtifact,
    submissionIds: Map<string, string>,
  ): Promise<void> {
    const leftSubmissionId = submissionIds.get(comparison.leftSubmissionKey);
    const rightSubmissionId = submissionIds.get(comparison.rightSubmissionKey);
    if (leftSubmissionId === undefined || rightSubmissionId === undefined) {
      throw new Error('Artifact references an unknown submission.');
    }
    const [leftId, rightId] =
      leftSubmissionId < rightSubmissionId
        ? [leftSubmissionId, rightSubmissionId]
        : [rightSubmissionId, leftSubmissionId];
    const result = await transaction.comparisonResult.upsert({
      where: {
        analysisRunId_leftSubmissionId_rightSubmissionId: {
          analysisRunId: runId,
          leftSubmissionId: leftId,
          rightSubmissionId: rightId,
        },
      },
      create: {
        analysisRunId: runId,
        leftSubmissionId: leftId,
        rightSubmissionId: rightId,
        overallScore: comparison.score,
        algorithmScores: { EXACT_HASH: comparison.score },
      },
      update: {
        overallScore: comparison.score,
        algorithmScores: { EXACT_HASH: comparison.score },
      },
    });
    await transaction.algorithmScore.deleteMany({ where: { comparisonResultId: result.id } });
    await transaction.matchedFragment.deleteMany({ where: { comparisonResultId: result.id } });
    await transaction.algorithmScore.create({
      data: {
        comparisonResultId: result.id,
        algorithm: 'EXACT_HASH',
        algorithmVersion: artifact.algorithmVersion,
        parameters: { representation: artifact.representation },
        score: comparison.score,
      },
    });
    if (comparison.evidence.length > 0) {
      await transaction.matchedFragment.createMany({
        data: comparison.evidence.map((evidence) => ({
          comparisonResultId: result.id,
          algorithm: 'EXACT_HASH',
          leftFilePath: evidence.leftPath,
          rightFilePath: evidence.rightPath,
          leftStartLine: evidence.startLine,
          leftEndLine: evidence.endLine,
          rightStartLine: evidence.startLine,
          rightEndLine: evidence.endLine,
          score: comparison.score,
          evidence: { representation: artifact.representation },
        })),
      });
    }
  }

  private async markFailure(
    jobId: string,
    runId: string,
    error: unknown,
    willRetry: boolean,
    startedAt: number,
  ): Promise<void> {
    const code = error instanceof AnalyzerRunError ? error.code : 'ANALYSIS_JOB_FAILED';
    const message = error instanceof Error ? error.message : 'Analysis job failed.';
    await this.prisma.client.$transaction(async (transaction) => {
      await transaction.algorithmJob.update({
        where: { id: jobId },
        data: {
          status: willRetry ? JobStatus.RETRYING : JobStatus.FAILED,
          errorCode: code,
          errorMessage: message.slice(0, 500),
          durationMs: Date.now() - startedAt,
          ...(willRetry ? {} : { completedAt: new Date() }),
        },
      });
      await transaction.analysisRun.update({
        where: { id: runId },
        data: {
          status: willRetry ? AnalysisStatus.QUEUED : AnalysisStatus.FAILED,
          ...(willRetry ? {} : { completedAt: new Date() }),
        },
      });
      await this.appendEvent(transaction, runId, willRetry ? 'job.status' : 'run.failed', {
        jobId,
        status: willRetry ? 'RETRYING' : 'FAILED',
        errorCode: code,
      });
    });
  }

  private async wasCanceled(jobId: string): Promise<boolean> {
    const job = await this.prisma.client.algorithmJob.findUnique({
      where: { id: jobId },
      select: { status: true },
    });
    return job?.status === JobStatus.CANCELED;
  }

  private retryable(error: unknown): boolean {
    if (error instanceof AnalyzerRunError) {
      return !['DUPLICATE_SUBMISSION', 'PREPROCESSING_FAILED'].includes(error.code);
    }
    return true;
  }

  private async recoverQueuedJobs(): Promise<void> {
    if (this.queue === undefined) return;
    const jobs = await this.prisma.client.algorithmJob.findMany({
      where: { status: { in: [JobStatus.QUEUED, JobStatus.RETRYING] } },
      select: { id: true },
      take: 100,
      orderBy: { createdAt: 'asc' },
    });
    for (const job of jobs) {
      await this.queue.add('analyze', { algorithmJobId: job.id }, { jobId: job.id });
    }
  }

  private async appendEvent(
    transaction: Prisma.TransactionClient,
    runId: string,
    type: string,
    payload: Prisma.InputJsonObject,
  ): Promise<void> {
    const counter = await transaction.analysisRun.update({
      where: { id: runId },
      data: { nextEventSequence: { increment: 1 } },
      select: { nextEventSequence: true },
    });
    await transaction.analysisRunEvent.create({
      data: {
        analysisRunId: runId,
        sequence: counter.nextEventSequence - 1n,
        type,
        payload,
      },
    });
  }
}
