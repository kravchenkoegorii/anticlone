export const uploadStatuses = [
  'CREATED',
  'UPLOADING',
  'VERIFYING',
  'COMPLETED',
  'FAILED',
  'CANCELED',
] as const;
export type UploadStatus = (typeof uploadStatuses)[number];

export const ingestionStatuses = [
  'PENDING',
  'SCANNING',
  'EXTRACTING',
  'INDEXING',
  'COMPLETED',
  'FAILED',
] as const;
export type IngestionStatus = (typeof ingestionStatuses)[number];

export const analysisStatuses = [
  'QUEUED',
  'RUNNING',
  'PARTIALLY_COMPLETED',
  'COMPLETED',
  'FAILED',
  'CANCELED',
] as const;
export type AnalysisStatus = (typeof analysisStatuses)[number];

export const jobStatuses = [
  'QUEUED',
  'RUNNING',
  'RETRYING',
  'SUCCEEDED',
  'FAILED',
  'CANCELED',
] as const;
export type JobStatus = (typeof jobStatuses)[number];

type TransitionMap<State extends string> = Readonly<Record<State, ReadonlySet<State>>>;

const uploadTransitions: TransitionMap<UploadStatus> = {
  CREATED: new Set(['UPLOADING', 'FAILED', 'CANCELED']),
  UPLOADING: new Set(['VERIFYING', 'FAILED', 'CANCELED']),
  VERIFYING: new Set(['COMPLETED', 'FAILED']),
  COMPLETED: new Set(),
  FAILED: new Set(),
  CANCELED: new Set(),
};

const ingestionTransitions: TransitionMap<IngestionStatus> = {
  PENDING: new Set(['SCANNING', 'FAILED']),
  SCANNING: new Set(['EXTRACTING', 'FAILED']),
  EXTRACTING: new Set(['INDEXING', 'FAILED']),
  INDEXING: new Set(['COMPLETED', 'FAILED']),
  COMPLETED: new Set(),
  FAILED: new Set(),
};

const analysisTransitions: TransitionMap<AnalysisStatus> = {
  QUEUED: new Set(['RUNNING', 'FAILED', 'CANCELED']),
  RUNNING: new Set(['PARTIALLY_COMPLETED', 'COMPLETED', 'FAILED', 'CANCELED']),
  PARTIALLY_COMPLETED: new Set(),
  COMPLETED: new Set(),
  FAILED: new Set(),
  CANCELED: new Set(),
};

const jobTransitions: TransitionMap<JobStatus> = {
  QUEUED: new Set(['RUNNING', 'FAILED', 'CANCELED']),
  RUNNING: new Set(['RETRYING', 'SUCCEEDED', 'FAILED', 'CANCELED']),
  RETRYING: new Set(['QUEUED', 'FAILED', 'CANCELED']),
  SUCCEEDED: new Set(),
  FAILED: new Set(),
  CANCELED: new Set(),
};

function canTransition<State extends string>(
  transitions: TransitionMap<State>,
  from: State,
  to: State,
): boolean {
  return from === to || transitions[from].has(to);
}

function assertTransition<State extends string>(
  subject: string,
  transitions: TransitionMap<State>,
  from: State,
  to: State,
): void {
  if (!canTransition(transitions, from, to)) {
    throw new InvalidStateTransitionError(subject, from, to);
  }
}

export class InvalidStateTransitionError extends Error {
  constructor(subject: string, from: string, to: string) {
    super(`Invalid ${subject} state transition: ${from} -> ${to}`);
    this.name = 'InvalidStateTransitionError';
  }
}

export const uploadStateMachine = {
  canTransition: (from: UploadStatus, to: UploadStatus) =>
    canTransition(uploadTransitions, from, to),
  assertTransition: (from: UploadStatus, to: UploadStatus) =>
    assertTransition('upload', uploadTransitions, from, to),
};

export const ingestionStateMachine = {
  canTransition: (from: IngestionStatus, to: IngestionStatus) =>
    canTransition(ingestionTransitions, from, to),
  assertTransition: (from: IngestionStatus, to: IngestionStatus) =>
    assertTransition('ingestion', ingestionTransitions, from, to),
};

export const analysisStateMachine = {
  canTransition: (from: AnalysisStatus, to: AnalysisStatus) =>
    canTransition(analysisTransitions, from, to),
  assertTransition: (from: AnalysisStatus, to: AnalysisStatus) =>
    assertTransition('analysis', analysisTransitions, from, to),
};

export const jobStateMachine = {
  canTransition: (from: JobStatus, to: JobStatus) => canTransition(jobTransitions, from, to),
  assertTransition: (from: JobStatus, to: JobStatus) =>
    assertTransition('job', jobTransitions, from, to),
};
