import { randomUUID } from 'node:crypto';

import { AnalysisStatus, CourseRole, JobStatus, Prisma } from '@anticlone/database';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  type OnModuleDestroy,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Queue } from 'bullmq';

import { PrismaService } from '../infrastructure/prisma.service.js';
import { RedisService } from '../infrastructure/redis.service.js';
import { ObjectStorageService } from '../infrastructure/object-storage.service.js';
import type { CreateAnalysisRunDto, UpdateReviewDto } from './analysis.dto.js';
import { ANALYSIS_QUEUE, type AnalysisQueuePayload } from './analysis.queue.js';

const instructorRoles = [CourseRole.OWNER, CourseRole.INSTRUCTOR];
const terminalStatuses: AnalysisStatus[] = [
  AnalysisStatus.COMPLETED,
  AnalysisStatus.PARTIALLY_COMPLETED,
  AnalysisStatus.FAILED,
  AnalysisStatus.CANCELED,
];
const algorithms = [
  'EXACT_HASH',
  'CHARACTER_NGRAM_JACCARD',
  'TOKEN_NGRAM_JACCARD',
  'WINNOWING',
  'GREEDY_STRING_TILING',
  'LONGEST_COMMON_SUBSEQUENCE',
  'AST_SUBTREE',
  'TREE_EDIT_DISTANCE',
] as const;

const algorithmDefaults = {
  characterNgramSize: 5,
  tokenNgramSize: 5,
  winnowingGramSize: 5,
  winnowingWindowSize: 4,
  minimumTileLength: 4,
  lcsMaxTokens: 600,
  gstMaxTokens: 1_200,
  astNgramSize: 3,
  treeEditMaxNodes: 500,
  levenshteinMaxRunes: 2000,
} as const;

function algorithmVersion(algorithm: (typeof algorithms)[number]): string {
  const version =
    algorithm === 'AST_SUBTREE' || algorithm === 'TREE_EDIT_DISTANCE' ? '1.2.0' : '1.1.0';
  return `${algorithm.toLowerCase().replaceAll('_', '-')}-${version}`;
}

@Injectable()
export class AnalysisService implements OnModuleDestroy {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(RedisService) private readonly redis: RedisService,
    @Inject(ANALYSIS_QUEUE) private readonly queue: Queue<AnalysisQueuePayload>,
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(ObjectStorageService) private readonly storage?: ObjectStorageService,
  ) {}

  async onModuleDestroy(): Promise<void> {
    await this.queue.close();
  }

  async create(userId: string, assignmentId: string, dto: CreateAnalysisRunDto) {
    const assignment = await this.prisma.client.assignment.findFirst({
      where: {
        id: assignmentId,
        course: { members: { some: { userId, role: { in: instructorRoles } } } },
      },
      include: {
        submissions: {
          where: { sourceBundleKey: { not: null } },
          select: { id: true, sourceBundleKey: true },
          orderBy: { id: 'asc' },
        },
      },
    });
    if (assignment === null) throw new NotFoundException('Assignment was not found.');
    if (assignment.submissions.length < 2) {
      throw new BadRequestException('At least two confirmed submissions are required.');
    }

    const representation = dto.representation ?? 'tokens';
    const scope = dto.scope ?? 'project';
    const candidateStrategy = dto.candidateStrategy ?? 'all-pairs';
    const candidateDefaults = {
      candidateStrategy,
      candidateMinShared: 2,
      candidateMaxFrequency: 10,
      candidateMinLengthRatio: 0.25,
    };
    const parameters = {
      ...algorithmDefaults,
      lcsMaxTokens: dto.lcsMaxTokens ?? algorithmDefaults.lcsMaxTokens,
      gstMaxTokens: dto.gstMaxTokens ?? algorithmDefaults.gstMaxTokens,
      treeEditMaxNodes: dto.treeEditMaxNodes ?? algorithmDefaults.treeEditMaxNodes,
    };
    const run = await this.prisma.client.analysisRun.create({
      data: {
        assignmentId,
        status: AnalysisStatus.QUEUED,
        progress: 0,
        nextEventSequence: 2n,
        configuration: {
          algorithms: algorithms.map((id) => ({
            id,
            representation,
            scope,
            ...candidateDefaults,
            ...parameters,
          })),
        },
        algorithmConfigurations: {
          create: algorithms.map((algorithm) => ({
            algorithm,
            algorithmVersion: algorithmVersion(algorithm),
            parameters: { representation, scope, ...candidateDefaults, ...parameters },
          })),
        },
        jobs: {
          create: algorithms.map((algorithm) => ({
            algorithm,
            algorithmVersion: algorithmVersion(algorithm),
            requestId: randomUUID(),
            parameters: {
              representation,
              scope,
              ...candidateDefaults,
              ...parameters,
              candidateBatchSize: this.config.getOrThrow<number>('ANALYSIS_CANDIDATE_BATCH_SIZE'),
            },
          })),
        },
        events: {
          create: {
            sequence: 1n,
            type: 'run.status',
            payload: { schemaVersion: 1, status: 'QUEUED', progress: 0 },
          },
        },
      },
      include: { jobs: true },
    });
    await Promise.all(run.jobs.map((job) => this.enqueue(job.id)));
    return this.get(userId, run.id);
  }

  async get(userId: string, runId: string) {
    const run = await this.prisma.client.analysisRun.findFirst({
      where: { id: runId, assignment: { course: { members: { some: { userId } } } } },
      include: {
        jobs: { orderBy: { createdAt: 'asc' } },
        events: {
          where: { type: 'result.available' },
          orderBy: { sequence: 'asc' },
          select: { payload: true },
        },
        results: {
          orderBy: { overallScore: 'desc' },
          include: {
            scores: true,
            fragments: true,
            leftSubmission: { select: { id: true, studentName: true } },
            rightSubmission: { select: { id: true, studentName: true } },
          },
        },
      },
    });
    if (run === null) throw new NotFoundException('Analysis run was not found.');
    const { events, jobs, ...runData } = run;
    const truncatedPairs = new Map<string, number>();
    for (const { payload } of events) {
      if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) continue;
      if (typeof payload.jobId === 'string' && typeof payload.truncatedPairs === 'number') {
        truncatedPairs.set(payload.jobId, payload.truncatedPairs);
      }
    }
    return this.json({
      ...runData,
      jobs: jobs.map((job) => ({ ...job, truncatedPairs: truncatedPairs.get(job.id) })),
    });
  }

  async overview(userId: string) {
    const runs = await this.prisma.client.analysisRun.findMany({
      where: { assignment: { course: { members: { some: { userId } } } } },
      orderBy: { createdAt: 'desc' },
      take: 12,
      select: {
        id: true,
        status: true,
        progress: true,
        createdAt: true,
        completedAt: true,
        assignment: {
          select: { id: true, name: true, course: { select: { id: true, name: true } } },
        },
      },
    });
    return this.json(runs);
  }

  async updateReview(userId: string, resultId: string, dto: UpdateReviewDto) {
    const result = await this.prisma.client.comparisonResult.findFirst({
      where: {
        id: resultId,
        run: {
          assignment: { course: { members: { some: { userId, role: { in: instructorRoles } } } } },
        },
      },
      select: { id: true },
    });
    if (result === null) throw new NotFoundException('Comparison result was not found.');
    const trimmedComment = dto.comment?.trim();
    const comment = trimmedComment === '' ? null : (trimmedComment ?? null);
    const label = dto.label ?? 'NEEDS_REVIEW';
    return this.prisma.client.$transaction(async (transaction) => {
      const updated = await transaction.comparisonResult.update({
        where: { id: result.id },
        data: { reviewLabel: label, reviewComment: comment },
      });
      await transaction.reviewDecision.upsert({
        where: { comparisonResultId: result.id },
        create: {
          comparisonResultId: result.id,
          reviewerId: userId,
          label,
          comment,
        },
        update: { reviewerId: userId, label, comment },
      });
      return updated;
    });
  }

  async events(userId: string, runId: string, after: bigint) {
    await this.requireRun(userId, runId);
    const events = await this.prisma.client.analysisRunEvent.findMany({
      where: { analysisRunId: runId, sequence: { gt: after } },
      orderBy: { sequence: 'asc' },
      take: 200,
    });
    return events.map((event) => ({
      id: event.sequence.toString(),
      event: event.type,
      data: {
        schemaVersion: 1,
        runId,
        occurredAt: event.occurredAt.toISOString(),
        ...(event.payload as Record<string, unknown>),
      },
    }));
  }

  async cancel(userId: string, runId: string) {
    await this.requireRun(userId, runId, true);
    const changed = await this.prisma.client.$transaction(async (transaction) => {
      const update = await transaction.analysisRun.updateMany({
        where: { id: runId, status: { in: [AnalysisStatus.QUEUED, AnalysisStatus.RUNNING] } },
        data: { status: AnalysisStatus.CANCELED, completedAt: new Date() },
      });
      if (update.count === 0) return false;
      await transaction.algorithmJob.updateMany({
        where: {
          analysisRunId: runId,
          status: { in: [JobStatus.QUEUED, JobStatus.RUNNING, JobStatus.RETRYING] },
        },
        data: { status: JobStatus.CANCELED, completedAt: new Date() },
      });
      await this.appendEvent(transaction, runId, 'run.status', {
        status: 'CANCELED',
        progress: 0,
      });
      return true;
    });
    if (changed) await this.redis.publish(`analysis:cancel:${runId}`, runId);
    return this.get(userId, runId);
  }

  async retry(userId: string, runId: string, reason?: string) {
    const original = await this.requireRun(userId, runId, true);
    if (!terminalStatuses.includes(original.status)) {
      throw new ConflictException('Only a terminal analysis run can be retried.');
    }
    const configuration = original.configuration as {
      algorithms?: {
        id?: string;
        representation?: string;
        scope?: string;
        candidateStrategy?: string;
        lcsMaxTokens?: number;
        gstMaxTokens?: number;
        treeEditMaxNodes?: number;
      }[];
    };
    return this.create(userId, original.assignmentId, {
      lcsMaxTokens: configuration.algorithms?.[0]?.lcsMaxTokens ?? algorithmDefaults.lcsMaxTokens,
      gstMaxTokens: configuration.algorithms?.[0]?.gstMaxTokens ?? algorithmDefaults.gstMaxTokens,
      treeEditMaxNodes:
        configuration.algorithms?.[0]?.treeEditMaxNodes ?? algorithmDefaults.treeEditMaxNodes,
      representation: this.representation(configuration.algorithms?.[0]?.representation),
      scope:
        configuration.algorithms?.[0]?.scope === 'file' ||
        configuration.algorithms?.[0]?.scope === 'function'
          ? configuration.algorithms[0].scope
          : 'project',
      candidateStrategy:
        configuration.algorithms?.[0]?.candidateStrategy === 'inverted-fingerprints' ||
        configuration.algorithms?.[0]?.candidateStrategy === 'minhash-lsh'
          ? configuration.algorithms[0].candidateStrategy
          : 'all-pairs',
    }).then(async (created) => {
      await this.prisma.client.$transaction([
        this.prisma.client.analysisRun.update({
          where: { id: created.id },
          data: { retryOfRunId: runId },
        }),
        this.prisma.client.auditEvent.create({
          data: {
            actorUserId: userId,
            action: 'analysis.retry',
            resourceType: 'AnalysisRun',
            resourceId: created.id,
            metadata: { retryOfRunId: runId, ...(reason === undefined ? {} : { reason }) },
          },
        }),
      ]);
      return this.get(userId, created.id);
    });
  }

  async delete(userId: string, runId: string): Promise<void> {
    const run = await this.prisma.client.analysisRun.findFirst({
      where: {
        id: runId,
        assignment: { course: { members: { some: { userId, role: { in: instructorRoles } } } } },
      },
      select: {
        id: true,
        status: true,
        jobs: { select: { id: true, resultObjectKey: true } },
        reports: { select: { objectKey: true } },
      },
    });
    if (run === null) throw new NotFoundException('Analysis run was not found.');
    if (!terminalStatuses.includes(run.status)) {
      throw new ConflictException('Cancel an active analysis run before deleting it.');
    }
    await this.prisma.client.$transaction([
      this.prisma.client.analysisRun.delete({ where: { id: run.id } }),
      this.prisma.client.auditEvent.create({
        data: {
          actorUserId: userId,
          action: 'analysis.delete',
          resourceType: 'AnalysisRun',
          resourceId: run.id,
        },
      }),
    ]);
    await Promise.all(run.jobs.map((job) => this.queue.remove(job.id).catch(() => undefined)));
    const storage = this.storage;
    if (storage === undefined) throw new Error('Object storage is unavailable.');
    await Promise.all([
      ...run.jobs.flatMap((job) =>
        job.resultObjectKey === null ? [] : [storage.deleteAnalysisArtifact(job.resultObjectKey)],
      ),
      ...run.reports.map((report) => storage.deleteReport(report.objectKey)),
    ]);
  }

  private async enqueue(algorithmJobId: string): Promise<void> {
    await this.queue.add('analyze', { algorithmJobId }, { jobId: algorithmJobId });
  }

  private async requireRun(userId: string, runId: string, instructor = false) {
    const run = await this.prisma.client.analysisRun.findFirst({
      where: {
        id: runId,
        assignment: {
          course: {
            members: {
              some: { userId, ...(instructor ? { role: { in: instructorRoles } } : {}) },
            },
          },
        },
      },
    });
    if (run === null) throw new NotFoundException('Analysis run was not found.');
    return run;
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

  private representation(
    value: string | undefined,
  ): 'raw' | 'formatted' | 'tokens' | 'blind' | 'consistent' | 'syntax' {
    return value === 'raw' ||
      value === 'formatted' ||
      value === 'blind' ||
      value === 'consistent' ||
      value === 'syntax'
      ? value
      : 'tokens';
  }

  private json<T>(value: T): T {
    return JSON.parse(
      JSON.stringify(value, (_key, item: unknown) =>
        typeof item === 'bigint' ? item.toString() : item,
      ),
    ) as T;
  }
}
