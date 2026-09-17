import type { AnalysisStatus, JobStatus } from './state-machines.js';

export interface AnalysisRunSnapshot {
  id: string;
  assignmentId: string;
  status: AnalysisStatus;
  progress: number;
  retryOfRunId: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AlgorithmJobSnapshot {
  id: string;
  analysisRunId: string;
  requestId: string;
  algorithm: string;
  algorithmVersion: string;
  status: JobStatus;
  attempt: number;
  maxAttempts: number;
  parserVersion: string | null;
  normalizationVersion: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: Date | null;
  completedAt: Date | null;
}
