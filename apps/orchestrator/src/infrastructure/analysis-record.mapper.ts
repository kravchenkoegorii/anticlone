import type { AlgorithmJob, AnalysisRun } from '@antiplagiarism/database';
import type { AlgorithmJobSnapshot, AnalysisRunSnapshot } from '@antiplagiarism/domain';

export function mapAnalysisRun(record: AnalysisRun): AnalysisRunSnapshot {
  return {
    id: record.id,
    assignmentId: record.assignmentId,
    status: record.status,
    progress: record.progress,
    retryOfRunId: record.retryOfRunId,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function mapAlgorithmJob(record: AlgorithmJob): AlgorithmJobSnapshot {
  return {
    id: record.id,
    analysisRunId: record.analysisRunId,
    requestId: record.requestId,
    algorithm: record.algorithm,
    algorithmVersion: record.algorithmVersion,
    status: record.status,
    attempt: record.attempt,
    maxAttempts: record.maxAttempts,
    parserVersion: record.parserVersion,
    normalizationVersion: record.normalizationVersion,
    errorCode: record.errorCode,
    errorMessage: record.errorMessage,
    startedAt: record.startedAt,
    completedAt: record.completedAt,
  };
}
