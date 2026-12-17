export interface User {
  id: string;
  email: string;
  displayName: string;
}

export interface Course {
  id: string;
  name: string;
  description: string | null;
  createdAt: string;
  updatedAt: string;
  _count?: { assignments: number };
  assignments?: Assignment[];
}

export type ProgrammingLanguage = 'JAVASCRIPT' | 'TYPESCRIPT' | 'PYTHON' | 'JAVA' | 'GO';

export interface Assignment {
  id: string;
  courseId: string;
  name: string;
  language: ProgrammingLanguage;
  rawRetentionDays: number;
  createdAt: string;
  updatedAt: string;
  submissionCount?: number;
  ingestionStatus?:
    | 'PENDING'
    | 'SCANNING'
    | 'EXTRACTING'
    | 'INDEXING'
    | 'READY_FOR_REVIEW'
    | 'CONFIRMED'
    | 'READY_FOR_ANALYSIS'
    | 'COMPLETED'
    | 'FAILED'
    | null;
  latestAnalysis?:
    (Pick<AnalysisRun, 'id' | 'status' | 'progress'> & { completedAt: string | null }) | null;
  recentAnalyses?: Pick<OverviewRun, 'id' | 'status' | 'progress' | 'createdAt' | 'completedAt'>[];
}

export interface AnalysisRun {
  id: string;
  assignmentId: string;
  status: 'QUEUED' | 'RUNNING' | 'PARTIALLY_COMPLETED' | 'COMPLETED' | 'FAILED' | 'CANCELED';
  progress: number;
  retryOfRunId: string | null;
  jobs: AnalysisJob[];
  results: ComparisonResult[];
}

export interface OverviewRun {
  id: string;
  status: AnalysisRun['status'];
  progress: number;
  createdAt: string;
  completedAt: string | null;
  assignment: { id: string; name: string; course: { id: string; name: string } };
}

export interface AnalysisJob {
  id: string;
  algorithm: string;
  status: string;
  progress: number;
  attempt: number;
  workerId: string | null;
  durationMs: number | null;
  truncatedPairs?: number;
  startedAt: string | null;
  errorCode: string | null;
}

export interface ComparisonResult {
  id: string;
  leftSubmission: { id: string; studentName: string };
  rightSubmission: { id: string; studentName: string };
  overallScore: number;
  reviewLabel: string | null;
  reviewComment: string | null;
  algorithmScores: Record<string, number>;
  fragments: {
    id: string;
    algorithm: string;
    leftFilePath: string;
    rightFilePath: string;
    leftStartLine: number;
    leftEndLine: number;
    rightStartLine: number;
    rightEndLine: number;
    evidence?: { kind?: 'shared-source-lines' | 'gst-tile'; tokenLength?: number } | null;
  }[];
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function csrfCookie(): string | undefined {
  return document.cookie
    .split('; ')
    .find((entry) => entry.startsWith('csrf_token='))
    ?.slice('csrf_token='.length);
}

async function csrfToken(): Promise<string> {
  const current = csrfCookie();
  if (current !== undefined) return decodeURIComponent(current);
  const response = await fetch('/v1/auth/csrf', { credentials: 'same-origin' });
  const body = (await response.json()) as { csrfToken: string };
  return body.csrfToken;
}

async function parseError(response: Response): Promise<ApiError> {
  const body = (await response.json().catch(() => null)) as {
    detail?: string;
    message?: string | string[];
    title?: string;
  } | null;
  const raw =
    body?.detail ?? body?.message ?? body?.title ?? `Request failed (${String(response.status)})`;
  return new ApiError(Array.isArray(raw) ? raw.join(' ') : raw, response.status);
}

export async function api<T>(
  path: string,
  options: RequestInit = {},
  retryAuthentication = true,
): Promise<T> {
  const method = options.method?.toUpperCase() ?? 'GET';
  const headers = new Headers(options.headers);
  if (options.body !== undefined) headers.set('Content-Type', 'application/json');
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) headers.set('x-csrf-token', await csrfToken());

  const response = await fetch(`/v1${path}`, { ...options, headers, credentials: 'same-origin' });
  if (response.status === 401 && retryAuthentication && !path.startsWith('/auth/')) {
    await api('/auth/refresh', { method: 'POST' }, false);
    return api<T>(path, options, false);
  }
  if (!response.ok) throw await parseError(response);
  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}
