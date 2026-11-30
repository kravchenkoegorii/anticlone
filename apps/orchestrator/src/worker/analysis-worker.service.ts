import { hostname } from 'node:os';

import { AnalysisStage, type AnalysisEvent } from '@anticlone/contracts';
import { AnalysisStatus, JobStatus, Prisma } from '@anticlone/database';
import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Job as BullJob, Queue, UnrecoverableError, Worker } from 'bullmq';
import { createClient, type RedisClientType } from 'redis';

import {
  ArtifactStorageService,
  type AnalysisArtifact,
} from '../infrastructure/artifact-storage.service.js';
import { PrismaService } from '../infrastructure/prisma.service.js';
import { AnalyzerClientService, mapLanguage } from './analyzer-client.service.js';
import { type AnalysisQueuePayload, redisConnection } from './analysis-queue.js';
import { hybridScore } from './hybrid-score.js';

class CanceledRunError extends Error {}

class AnalyzerRunError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const activeJobStatuses: JobStatus[] = [JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING];

@Injectable()
export class AnalysisWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly connection: ReturnType<typeof redisConnection>;
  private readonly queueName: string;
  private readonly concurrency: number;
  private readonly workerId = `${hostname()}:${String(process.pid)}`;
  private readonly cancelSubscriber: RedisClientType;
  private readonly activeStreams = new Map<string, { requestId: string; cancel: () => void }>();
  private readonly runLocks = new Map<string, Promise<void>>();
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
    const job = await this.prisma.client.algorithmJob.findUnique({
      where: { id: queueJob.data.algorithmJobId },
      select: { analysisRunId: true },
    });
    if (job === null) return;
    return this.withRunLock(job.analysisRunId, () => this.processLocked(queueJob));
  }

  private async processLocked(queueJob: BullJob<AnalysisQueuePayload>): Promise<void> {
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
        algorithm: record.algorithm,
        representation:
          typeof parameters.representation === 'string' ? parameters.representation : 'tokens',
        scope: typeof parameters.scope === 'string' ? parameters.scope : 'project',
        parameters: Object.fromEntries(
          Object.entries(parameters)
            .filter(([key]) => key !== 'candidateBatchSize')
            .map(([key, value]) => [key, String(value)]),
        ),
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
      await this.persistResult(
        record.id,
        record.analysisRunId,
        record.algorithm,
        resultObjectKey,
        startedAt,
      );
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
      const jobs = await transaction.algorithmJob.findMany({
        where: { analysisRunId: runId },
        select: { progress: true },
      });
      const overallProgress = Math.round(
        jobs.reduce((total, job) => total + job.progress, 0) / Math.max(jobs.length, 1),
      );
      await transaction.analysisRun.updateMany({
        where: { id: runId, status: AnalysisStatus.RUNNING },
        data: { progress: overallProgress },
      });
      await this.appendEvent(transaction, runId, 'progress', {
        jobId,
        stage: AnalysisStage[event.stage],
        progress: overallProgress,
        message: event.message,
        ...(event.errorCode === '' ? {} : { errorCode: event.errorCode }),
      });
    });
  }

  private async persistResult(
    jobId: string,
    runId: string,
    algorithm: string,
    objectKey: string,
    startedAt: number,
  ): Promise<void> {
    const stored = await this.artifacts.readAnalysisArtifact(objectKey);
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
          algorithm,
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
      await this.appendEvent(transaction, runId, 'result.available', {
        jobId,
        algorithm,
        objectKey,
        checksum: stored.checksum,
        comparisonCount: stored.artifact.comparisons.length,
        truncatedPairs: stored.artifact.comparisons.filter(
          (comparison) => comparison.truncated === true,
        ).length,
      });
    });
    await this.refreshRunStatus(runId);
  }

  private async persistComparison(
    transaction: Prisma.TransactionClient,
    runId: string,
    algorithm: string,
    comparison: AnalysisArtifact['comparisons'][number],
    artifact: AnalysisArtifact,
    submissionIds: Map<string, string>,
  ): Promise<void> {
    const leftSubmissionId = submissionIds.get(comparison.leftSubmissionKey);
    const rightSubmissionId = submissionIds.get(comparison.rightSubmissionKey);
    if (leftSubmissionId === undefined || rightSubmissionId === undefined) {
      throw new Error('Artifact references an unknown submission.');
    }
    const sameOrder = leftSubmissionId < rightSubmissionId;
    const [leftId, rightId] = sameOrder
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
        algorithmScores: { [algorithm]: comparison.score },
      },
      update: {
        overallScore: comparison.score,
      },
    });
    const algorithmScores = {
      ...(result.algorithmScores as Record<string, number>),
      [algorithm]: comparison.score,
    };
    await transaction.algorithmScore.upsert({
      where: { comparisonResultId_algorithm: { comparisonResultId: result.id, algorithm } },
      create: {
        comparisonResultId: result.id,
        algorithm,
        algorithmVersion: artifact.algorithmVersion,
        parameters: { ...artifact.parameters, representation: artifact.representation },
        score: comparison.score,
      },
      update: {
        algorithmVersion: artifact.algorithmVersion,
        parameters: { ...artifact.parameters, representation: artifact.representation },
        score: comparison.score,
      },
    });
    await transaction.matchedFragment.deleteMany({
      where: { comparisonResultId: result.id, algorithm },
    });
    if (comparison.evidence.length > 0) {
      await transaction.matchedFragment.createMany({
        data: comparison.evidence.map((evidence) => {
          const artifactLeft = {
            path: evidence.leftPath,
            startLine: evidence.startLine,
            endLine: evidence.endLine,
            startOffset: evidence.leftStartOffset,
            endOffset: evidence.leftEndOffset,
            startToken: evidence.leftStartToken,
          };
          const artifactRight = {
            path: evidence.rightPath,
            startLine: evidence.rightStartLine ?? evidence.startLine,
            endLine: evidence.rightEndLine ?? evidence.endLine,
            startOffset: evidence.rightStartOffset,
            endOffset: evidence.rightEndOffset,
            startToken: evidence.rightStartToken,
          };
          const [left, right] = sameOrder
            ? [artifactLeft, artifactRight]
            : [artifactRight, artifactLeft];
          return {
            comparisonResultId: result.id,
            algorithm,
            leftFilePath: left.path,
            rightFilePath: right.path,
            leftStartLine: left.startLine,
            leftEndLine: left.endLine,
            rightStartLine: right.startLine,
            rightEndLine: right.endLine,
            score: comparison.score,
            evidence: {
              kind: evidence.kind,
              representation: artifact.representation,
              leftStartOffset: left.startOffset,
              leftEndOffset: left.endOffset,
              rightStartOffset: right.startOffset,
              rightEndOffset: right.endOffset,
              leftStartToken: left.startToken,
              rightStartToken: right.startToken,
              tokenLength: evidence.tokenLength,
            },
          };
        }),
      });
    }
    const persistedScores = await transaction.algorithmScore.findMany({
      where: { comparisonResultId: result.id },
      select: { algorithm: true, score: true },
    });
    const configurations = await transaction.analysisAlgorithmConfig.findMany({
      where: { analysisRunId: runId },
      select: { algorithm: true, weight: true },
    });
    const weights = new Map(
      configurations.map((configuration) => [configuration.algorithm, configuration.weight]),
    );
    await transaction.comparisonResult.update({
      where: { id: result.id },
      data: {
        algorithmScores,
        overallScore: hybridScore(
          persistedScores.map((score) => ({
            algorithm: score.algorithm,
            score: score.score,
            weight: weights.get(score.algorithm) ?? 1,
          })),
        ),
      },
    });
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
      await this.appendEvent(transaction, runId, willRetry ? 'job.status' : 'run.failed', {
        jobId,
        status: willRetry ? 'RETRYING' : 'FAILED',
        errorCode: code,
      });
    });
    await this.refreshRunStatus(runId);
  }

  private async refreshRunStatus(runId: string): Promise<void> {
    const jobs = await this.prisma.client.algorithmJob.findMany({
      where: { analysisRunId: runId },
      select: { status: true, progress: true },
    });
    const progress = Math.round(
      jobs.reduce((sum, job) => sum + job.progress, 0) / Math.max(jobs.length, 1),
    );
    const pending = jobs.some((job) => activeJobStatuses.includes(job.status));
    if (pending) {
      await this.prisma.client.analysisRun.update({
        where: { id: runId },
        data: { status: AnalysisStatus.RUNNING, progress },
      });
      return;
    }
    const succeeded = jobs.filter((job) => job.status === JobStatus.SUCCEEDED).length;
    const status =
      succeeded === jobs.length
        ? AnalysisStatus.COMPLETED
        : succeeded > 0
          ? AnalysisStatus.PARTIALLY_COMPLETED
          : jobs.every((job) => job.status === JobStatus.CANCELED)
            ? AnalysisStatus.CANCELED
            : AnalysisStatus.FAILED;
    const changed = await this.prisma.client.analysisRun.updateMany({
      where: { id: runId, status: { in: [AnalysisStatus.QUEUED, AnalysisStatus.RUNNING] } },
      data: { status, progress, completedAt: new Date() },
    });
    if (changed.count > 0) {
      await this.prisma.client.$transaction((transaction) =>
        this.appendEvent(transaction, runId, 'run.completed', { status, progress }),
      );
    }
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

  private async withRunLock<T>(runId: string, work: () => Promise<T>): Promise<T> {
    const previous = this.runLocks.get(runId) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const current = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.runLocks.set(runId, current);
    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.runLocks.get(runId) === current) this.runLocks.delete(runId);
    }
  }
}
