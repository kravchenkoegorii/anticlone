import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, type SyntheticEvent, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';

import {
  api,
  ApiError,
  type AnalysisRun,
  type Assignment,
  type Course,
  type OverviewRun,
  type ProgrammingLanguage,
  type User,
} from './api.js';
import { UploadDialog } from './UploadDialog.js';
import { AnalysisDialog } from './AnalysisDialog.js';
import { ResultsWorkspace } from './ResultsWorkspace.js';
import { algorithmLabel } from './similarity.js';

const languages: { value: ProgrammingLanguage; label: string }[] = [
  { value: 'JAVASCRIPT', label: 'JavaScript' },
  { value: 'TYPESCRIPT', label: 'TypeScript' },
  { value: 'PYTHON', label: 'Python' },
  { value: 'JAVA', label: 'Java' },
  { value: 'GO', label: 'Go' },
];

const runDateFormatter = new Intl.DateTimeFormat('en', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

function runStatusLabel(status: AnalysisRun['status']): string {
  return status
    .toLowerCase()
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ');
}

function analysisRunPath(runId: string, courseId?: string): string {
  if (courseId === undefined) return `/analysis-runs/${runId}`;
  return `/analysis-runs/${runId}?fromCourse=${encodeURIComponent(courseId)}`;
}

function assignmentStatus(assignment: Assignment): { label: string; completed: boolean } {
  const latest = assignment.latestAnalysis;
  if (latest?.status === 'COMPLETED' || latest?.status === 'PARTIALLY_COMPLETED') {
    return { label: 'Completed', completed: true };
  }
  if (latest?.status === 'RUNNING' || latest?.status === 'QUEUED') {
    return { label: 'Analysis in progress', completed: false };
  }
  if (latest?.status === 'FAILED' || latest?.status === 'CANCELED') {
    return { label: 'Latest analysis needs attention', completed: false };
  }
  if (assignment.ingestionStatus === 'READY_FOR_ANALYSIS') {
    return { label: 'Ready for analysis', completed: true };
  }
  if (assignment.ingestionStatus === 'READY_FOR_REVIEW')
    return { label: 'Review archive', completed: false };
  if (assignment.ingestionStatus === 'SCANNING')
    return { label: 'Scanning archive', completed: false };
  if (assignment.ingestionStatus === 'FAILED') {
    return { label: 'Archive needs attention', completed: false };
  }
  return { label: 'Ready for upload', completed: false };
}

function AssignmentStatus({ assignment }: { assignment: Assignment }) {
  const status = assignmentStatus(assignment);
  return (
    <span className={`status-pill assignment-status ${status.completed ? 'status-completed' : ''}`}>
      {status.label}
    </span>
  );
}

type DeletionTarget =
  { kind: 'course'; name: string } | { kind: 'assignment'; id: string; name: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong. Please try again.';
}

function formString(form: FormData, name: string): string {
  const value = form.get(name);
  return typeof value === 'string' ? value : '';
}

function AuthPage({ mode }: { mode: 'login' | 'register' }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string>();
  const mutation = useMutation({
    mutationFn: async (form: FormData) => {
      const payload = {
        email: formString(form, 'email'),
        password: formString(form, 'password'),
        ...(mode === 'register' ? { displayName: formString(form, 'displayName') } : {}),
      };
      return api<{ user: User }>(
        `/auth/${mode}`,
        { method: 'POST', body: JSON.stringify(payload) },
        false,
      );
    },
    onSuccess: ({ user }) => {
      queryClient.setQueryData(['me'], user);
      void navigate('/courses');
    },
    onError: (cause) => setError(errorMessage(cause)),
  });

  function submit(event: SyntheticEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(undefined);
    mutation.mutate(new FormData(event.currentTarget));
  }

  return (
    <main className="auth-layout">
      <section className="auth-intro">
        <Link className="brand brand-light" to="/">
          AntiClone
        </Link>
        <div>
          <p className="eyebrow light">Source-code similarity workspace</p>
          <h1>
            See the evidence.
            <br />
            Make the decision.
          </h1>
          <p>Compare a whole student group with explainable signals, not a single opaque score.</p>
        </div>
        <p className="auth-footnote">
          Built for academic review · Your data stays in your deployment
        </p>
      </section>
      <section className="auth-panel">
        <form className="auth-form" onSubmit={submit}>
          <p className="kicker">{mode === 'login' ? 'Welcome back' : 'Create workspace'}</p>
          <h2>{mode === 'login' ? 'Sign in to continue' : 'Start reviewing submissions'}</h2>
          {mode === 'register' && (
            <Field label="Your name" name="displayName" autoComplete="name" minLength={2} />
          )}
          <Field label="Email address" name="email" type="email" autoComplete="email" />
          <Field
            label="Password"
            name="password"
            type="password"
            autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            minLength={mode === 'register' ? 12 : 1}
          />
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <button className="primary-button" disabled={mutation.isPending}>
            {mutation.isPending ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}
          </button>
          <p className="switch-auth">
            {mode === 'login' ? 'New here?' : 'Already have an account?'}{' '}
            <Link to={mode === 'login' ? '/register' : '/login'}>
              {mode === 'login' ? 'Create an account' : 'Sign in'}
            </Link>
          </p>
        </form>
      </section>
    </main>
  );
}

function Field({
  label,
  ...props
}: {
  label: string;
  name: string;
  type?: string;
  autoComplete?: string;
  minLength?: number;
  defaultValue?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input required {...props} />
    </label>
  );
}

function Protected({ children }: { children: (user: User) => ReactNode }) {
  const me = useQuery({
    queryKey: ['me'],
    queryFn: () => api<{ user: User }>('/auth/me', {}, false).then((value) => value.user),
    retry: false,
  });
  if (me.isPending) return <LoadingScreen />;
  if (me.error instanceof ApiError && me.error.status === 401) {
    return <Navigate to="/login" replace />;
  }
  if (me.isError) {
    return <State title="Unable to load your workspace" detail={errorMessage(me.error)} />;
  }
  return children(me.data);
}

function Shell({ user, children }: { user: User; children: ReactNode }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
  );
  const logout = useMutation({
    mutationFn: () => api<undefined>('/auth/logout', { method: 'POST' }, false),
    onSettled: () => {
      queryClient.clear();
      void navigate('/login');
    },
  });
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main-content">
        Skip to content
      </a>
      <header className="app-header">
        <Link className="brand" to="/courses">
          <span className="brand-mark">A</span> AntiClone
        </Link>
        <nav>
          <Link to="/overview">Overview</Link>
          <Link to="/courses">Courses</Link>
          <ThemeToggle
            isDark={theme === 'dark'}
            onToggle={() => {
              const next = theme === 'dark' ? 'light' : 'dark';
              document.documentElement.dataset.theme = next;
              window.localStorage.setItem('theme', next);
              setTheme(next);
            }}
          />
          <span className="user-chip">{user.displayName.slice(0, 1).toUpperCase()}</span>
          <button className="text-button" onClick={() => logout.mutate()}>
            Sign out
          </button>
        </nav>
      </header>
      <main className="workspace" id="main-content">
        {children}
      </main>
    </div>
  );
}

function OverviewPage({ user }: { user: User }) {
  const overview = useQuery({
    queryKey: ['overview'],
    queryFn: () => api<OverviewRun[]>('/overview'),
  });
  return (
    <Shell user={user}>
      <div className="page-heading run-heading">
        <div>
          <p className="kicker">Overview</p>
          <h1>Recent analysis runs</h1>
          <p>Track active work, failures, and completed batches across your courses.</p>
        </div>
        <Link className="primary-button compact button-link" to="/courses">
          Open courses
        </Link>
      </div>
      {overview.isPending ? (
        <OverviewSkeleton />
      ) : overview.isError ? (
        <State title="Overview could not be loaded" detail={errorMessage(overview.error)} />
      ) : overview.data.length === 0 ? (
        <State
          title="No analysis runs yet"
          detail="Upload a ZIP to an assignment, then start analysis to see results here."
          action={
            <Link className="primary-button button-link" to="/courses">
              Go to courses
            </Link>
          }
        />
      ) : (
        <div className="overview-list">
          {overview.data.map((run) => (
            <article className="overview-run" key={run.id}>
              <div>
                <p className="kicker">{run.assignment.course.name}</p>
                <h2>{run.assignment.name}</h2>
                <small>{runDateFormatter.format(new Date(run.createdAt))}</small>
              </div>
              <div className="run-state">
                <span className={`status-pill status-${run.status.toLowerCase()}`}>
                  {run.status.replaceAll('_', ' ')}
                </span>
                <strong>{run.progress}%</strong>
              </div>
              <Link className="card-link" to={`/analysis-runs/${run.id}`}>
                Open run →
              </Link>
            </article>
          ))}
        </div>
      )}
    </Shell>
  );
}

function RunPage({ user }: { user: User }) {
  const { runId = '' } = useParams();
  const location = useLocation();
  const sourceCourseId = new URLSearchParams(location.search).get('fromCourse');
  const backTo = sourceCourseId === null ? '/overview' : `/courses/${sourceCourseId}`;
  const backLabel = sourceCourseId === null ? '← Overview' : '← Course assignments';
  const run = useQuery({
    queryKey: ['analysis-run', runId],
    queryFn: () => api<AnalysisRun>(`/analysis-runs/${runId}`),
    retry: false,
    refetchInterval: (query) =>
      query.state.data !== undefined &&
      !['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELED'].includes(query.state.data.status)
        ? 2_000
        : false,
  });
  const { data: runData, refetch } = run;
  const [connection, setConnection] = useState<'connecting' | 'live' | 'reconnecting'>(
    'connecting',
  );
  useEffect(() => {
    if (
      runData === undefined ||
      ['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELED'].includes(runData.status)
    ) {
      return undefined;
    }
    const source = new EventSource(`/v1/analysis-runs/${runId}/events`, { withCredentials: true });
    const refresh = () => void refetch();
    source.onopen = () => setConnection('live');
    source.onerror = () => setConnection('reconnecting');
    for (const event of [
      'run.status',
      'progress',
      'result.available',
      'run.completed',
      'run.failed',
    ]) {
      source.addEventListener(event, refresh);
    }
    return () => source.close();
  }, [refetch, runData, runId]);
  if (run.isPending)
    return (
      <Shell user={user}>
        <RunPageSkeleton />
      </Shell>
    );
  if (run.isError) {
    return (
      <Shell user={user}>
        <State title="Analysis run could not be loaded" detail={errorMessage(run.error)} />
      </Shell>
    );
  }
  return (
    <Shell user={user}>
      <Link className="back-link" to={backTo}>
        {backLabel}
      </Link>
      <div className="page-heading run-heading">
        <div>
          <p className="kicker">Analysis run</p>
          <h1>Run results</h1>
          {!['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELED'].includes(
            run.data.status,
          ) && (
            <p className="live-connection" aria-live="polite">
              {connection === 'live'
                ? 'Live updates connected'
                : connection === 'reconnecting'
                  ? 'Reconnecting to live updates…'
                  : 'Connecting to live updates…'}
            </p>
          )}
        </div>
        <span className={`status-pill status-${run.data.status.toLowerCase()}`}>
          {run.data.status.replaceAll('_', ' ')} · {run.data.progress}%
        </span>
      </div>
      <section className="section">
        <div className="section-title">
          <div>
            <h2>Algorithm jobs</h2>
            <p>Each method is independently durable and retryable.</p>
          </div>
          <span>{run.data.jobs.length} total</span>
        </div>
        <div className="run-jobs-list">
          {run.data.jobs.map((job) => (
            <article key={job.id}>
              <strong>{algorithmLabel(job.algorithm)}</strong>
              <span>{job.status}</span>
              <small>
                Attempt {job.attempt}
                {job.durationMs === null ? '' : ` · ${String(job.durationMs)} ms`}
                {(job.truncatedPairs ?? 0) > 0 &&
                  ` · ${String(job.truncatedPairs)} pairs used prefixes`}
              </small>
            </article>
          ))}
        </div>
      </section>
      {run.data.status === 'COMPLETED' || run.data.status === 'PARTIALLY_COMPLETED' ? (
        <section className="section run-results-section">
          <div className="section-title">
            <div>
              <h2>Pair results</h2>
              <p>Explore the pair list or similarity matrix.</p>
            </div>
            <div className="report-links" aria-label="Export full analysis report">
              <a href={`/v1/analysis-runs/${run.data.id}/export/csv`}>CSV</a>
              <a href={`/v1/analysis-runs/${run.data.id}/export/html`}>HTML</a>
              <a href={`/v1/analysis-runs/${run.data.id}/export/pdf`}>PDF</a>
            </div>
          </div>
          <ResultsWorkspace results={run.data.results} />
        </section>
      ) : null}
    </Shell>
  );
}

function CoursesPage({ user }: { user: User }) {
  const client = useQueryClient();
  const [showCreate, setShowCreate] = useState(false);
  const courses = useQuery({ queryKey: ['courses'], queryFn: () => api<Course[]>('/courses') });
  const create = useMutation({
    mutationFn: (form: FormData) =>
      api<Course>('/courses', {
        method: 'POST',
        body: JSON.stringify({ name: form.get('name'), description: form.get('description') }),
      }),
    onSuccess: async () => {
      setShowCreate(false);
      await client.invalidateQueries({ queryKey: ['courses'] });
    },
  });
  return (
    <Shell user={user}>
      <div className="page-heading">
        <div>
          <p className="kicker">Workspace</p>
          <h1>Your courses</h1>
          <p>Create a course for each class, then add one assignment for every ZIP batch.</p>
        </div>
        <button className="primary-button compact" onClick={() => setShowCreate(true)}>
          New course
        </button>
      </div>
      {showCreate && (
        <Modal title="Create a course" onClose={() => setShowCreate(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate(new FormData(event.currentTarget));
            }}
          >
            <Field label="Course name" name="name" minLength={2} />
            <label className="field">
              <span>
                Description <small>Optional</small>
              </span>
              <textarea name="description" rows={4} />
            </label>
            {create.isError && <div className="error">{errorMessage(create.error)}</div>}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </button>
              <button className="primary-button" disabled={create.isPending}>
                Create course
              </button>
            </div>
          </form>
        </Modal>
      )}
      {courses.isPending ? (
        <CardSkeletons />
      ) : courses.isError ? (
        <State title="Courses could not be loaded" detail={errorMessage(courses.error)} />
      ) : courses.data.length === 0 ? (
        <State
          title="No courses yet"
          detail="Create a course to organize assignments for a class or group."
          action={
            <button className="primary-button" onClick={() => setShowCreate(true)}>
              Create your first course
            </button>
          }
        />
      ) : (
        <div className="course-grid">
          {courses.data.map((course) => (
            <Link className="course-card" key={course.id} to={`/courses/${course.id}`}>
              <div className="course-icon">{course.name.slice(0, 2).toUpperCase()}</div>
              <div>
                <h2>{course.name}</h2>
                <p>{course.description ?? 'No description'}</p>
              </div>
              <dl>
                <div>
                  <dt>Assignments</dt>
                  <dd>{course._count?.assignments ?? 0}</dd>
                </div>
              </dl>
              <span className="card-link">Open course →</span>
            </Link>
          ))}
        </div>
      )}
    </Shell>
  );
}

function CoursePage({ user }: { user: User }) {
  const { courseId = '' } = useParams();
  const client = useQueryClient();
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [deletionTarget, setDeletionTarget] = useState<DeletionTarget>();
  const [uploadAssignment, setUploadAssignment] = useState<Assignment>();
  const [analysisAssignment, setAnalysisAssignment] = useState<Assignment>();
  const course = useQuery({
    queryKey: ['course', courseId],
    queryFn: () => api<Course>(`/courses/${courseId}`),
    retry: false,
  });
  const create = useMutation({
    mutationFn: (form: FormData) =>
      api<Assignment>(`/courses/${courseId}/assignments`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          language: form.get('language'),
          rawRetentionDays: Number(form.get('rawRetentionDays')),
        }),
      }),
    onSuccess: async () => {
      setShowCreate(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['course', courseId] }),
        client.invalidateQueries({ queryKey: ['courses'] }),
      ]);
    },
  });
  const remove = useMutation({
    mutationFn: () => api<undefined>(`/courses/${courseId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDeletionTarget(undefined);
      await client.invalidateQueries({ queryKey: ['courses'] });
      void navigate('/courses');
    },
  });
  const update = useMutation({
    mutationFn: (form: FormData) =>
      api<Course>(`/courses/${courseId}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: formString(form, 'name'),
          description: formString(form, 'description'),
        }),
      }),
    onSuccess: async () => {
      setShowEdit(false);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['course', courseId] }),
        client.invalidateQueries({ queryKey: ['courses'] }),
      ]);
    },
  });
  const removeAssignment = useMutation({
    mutationFn: (assignmentId: string) =>
      api<undefined>(`/assignments/${assignmentId}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setDeletionTarget(undefined);
      await Promise.all([
        client.invalidateQueries({ queryKey: ['course', courseId] }),
        client.invalidateQueries({ queryKey: ['courses'] }),
        client.invalidateQueries({ queryKey: ['overview'] }),
      ]);
    },
  });

  if (course.isPending)
    return (
      <Shell user={user}>
        <CourseDetailSkeleton />
      </Shell>
    );
  if (course.error instanceof ApiError && course.error.status === 404) {
    return (
      <Shell user={user}>
        <State
          title="Course not found"
          detail="It may have been removed, or you do not have access."
          action={
            <Link className="primary-button button-link" to="/courses">
              Back to courses
            </Link>
          }
        />
      </Shell>
    );
  }
  if (course.isError)
    return (
      <Shell user={user}>
        <State title="Course could not be loaded" detail={errorMessage(course.error)} />
      </Shell>
    );
  const assignments = course.data.assignments ?? [];
  return (
    <Shell user={user}>
      <Link className="back-link" to="/courses">
        ← All courses
      </Link>
      <div className="page-heading course-heading">
        <div>
          <p className="kicker">Course</p>
          <h1>{course.data.name}</h1>
          <p>{course.data.description ?? 'No description provided.'}</p>
        </div>
        <div className="heading-actions">
          <button
            className="danger-button"
            onClick={() => setDeletionTarget({ kind: 'course', name: course.data.name })}
          >
            Delete course
          </button>
          <button className="secondary-button compact" onClick={() => setShowEdit(true)}>
            Edit course
          </button>
          <button className="primary-button compact" onClick={() => setShowCreate(true)}>
            New assignment
          </button>
        </div>
      </div>
      {showCreate && (
        <Modal title="Create an assignment" onClose={() => setShowCreate(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              create.mutate(new FormData(event.currentTarget));
            }}
          >
            <Field label="Assignment name" name="name" minLength={2} />
            <label className="field">
              <span>Programming language</span>
              <select name="language" defaultValue="TYPESCRIPT">
                {languages.map((language) => (
                  <option key={language.value} value={language.value}>
                    {language.label}
                  </option>
                ))}
              </select>
              <small>Every student folder in this ZIP is expected to use this language.</small>
            </label>
            <label className="field">
              <span>Keep raw source files</span>
              <select name="rawRetentionDays" defaultValue="7">
                <option value="1">1 day</option>
                <option value="7">7 days</option>
                <option value="30">30 days</option>
                <option value="90">90 days</option>
              </select>
            </label>
            {create.isError && <div className="error">{errorMessage(create.error)}</div>}
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => setShowCreate(false)}
              >
                Cancel
              </button>
              <button className="primary-button" disabled={create.isPending}>
                Create assignment
              </button>
            </div>
          </form>
        </Modal>
      )}
      {showEdit && (
        <Modal title="Edit course" onClose={() => setShowEdit(false)}>
          <form
            onSubmit={(event) => {
              event.preventDefault();
              update.mutate(new FormData(event.currentTarget));
            }}
          >
            <Field defaultValue={course.data.name} label="Course name" name="name" minLength={2} />
            <label className="field">
              <span>
                Description <small>Optional</small>
              </span>
              <textarea defaultValue={course.data.description ?? ''} name="description" rows={4} />
            </label>
            {update.isError && <div className="error">{errorMessage(update.error)}</div>}
            <div className="modal-actions">
              <button className="secondary-button" onClick={() => setShowEdit(false)} type="button">
                Cancel
              </button>
              <button className="primary-button" disabled={update.isPending}>
                {update.isPending ? 'Saving…' : 'Save changes'}
              </button>
            </div>
          </form>
        </Modal>
      )}
      {deletionTarget !== undefined && (
        <DeleteConfirmationDialog
          error={
            deletionTarget.kind === 'course'
              ? remove.isError
                ? errorMessage(remove.error)
                : undefined
              : removeAssignment.isError
                ? errorMessage(removeAssignment.error)
                : undefined
          }
          isPending={
            deletionTarget.kind === 'course' ? remove.isPending : removeAssignment.isPending
          }
          name={deletionTarget.name}
          onCancel={() => setDeletionTarget(undefined)}
          onConfirm={() => {
            if (deletionTarget.kind === 'course') {
              remove.mutate();
              return;
            }
            removeAssignment.mutate(deletionTarget.id);
          }}
          type={deletionTarget.kind}
        />
      )}
      {uploadAssignment !== undefined && (
        <UploadDialog
          assignment={uploadAssignment}
          onClose={() => setUploadAssignment(undefined)}
          onReadyForAnalysis={() => {
            void client.invalidateQueries({ queryKey: ['course', courseId] });
            void client.invalidateQueries({ queryKey: ['courses'] });
          }}
        />
      )}
      {analysisAssignment !== undefined && (
        <AnalysisDialog
          assignment={analysisAssignment}
          onClose={() => setAnalysisAssignment(undefined)}
        />
      )}
      <section className="section">
        <div className="section-title">
          <div>
            <h2>Assignments</h2>
            <p>One assignment accepts one ZIP with one folder per student.</p>
          </div>
          <span>{assignments.length} total</span>
        </div>
        {assignments.length === 0 ? (
          <State
            title="No assignments yet"
            detail="Create an assignment, choose its programming language, then upload the class ZIP."
            action={
              <button className="primary-button" onClick={() => setShowCreate(true)}>
                Create assignment
              </button>
            }
          />
        ) : (
          <div className="assignment-list">
            {assignments.map((assignment) => (
              <article className="assignment-row" key={assignment.id}>
                <div className="language-badge">
                  {languages.find((entry) => entry.value === assignment.language)?.label ??
                    assignment.language}
                </div>
                <div>
                  <h3>{assignment.name}</h3>
                  <p>
                    {assignment.submissionCount === undefined || assignment.submissionCount === 0
                      ? 'Upload a ZIP to add submissions'
                      : `${String(assignment.submissionCount)} submissions ready for analysis`}
                  </p>
                </div>
                <div className="assignment-action">
                  <AssignmentStatus assignment={assignment} />
                  <button onClick={() => setUploadAssignment(assignment)}>
                    {assignment.submissionCount !== undefined && assignment.submissionCount > 0
                      ? 'Upload another ZIP'
                      : 'Upload ZIP'}
                  </button>
                  {assignment.latestAnalysis !== undefined &&
                    assignment.latestAnalysis !== null && (
                      <Link
                        className="primary-button compact button-link"
                        to={analysisRunPath(assignment.latestAnalysis.id, assignment.courseId)}
                      >
                        View analysis
                      </Link>
                    )}
                  <button
                    className={
                      assignment.latestAnalysis === undefined || assignment.latestAnalysis === null
                        ? 'primary-button compact'
                        : 'secondary-button compact'
                    }
                    onClick={() => setAnalysisAssignment(assignment)}
                  >
                    {assignment.latestAnalysis === undefined || assignment.latestAnalysis === null
                      ? 'Analyze'
                      : 'Analyze again'}
                  </button>
                  <button
                    className="danger-button compact"
                    disabled={removeAssignment.isPending}
                    onClick={() =>
                      setDeletionTarget({
                        kind: 'assignment',
                        id: assignment.id,
                        name: assignment.name,
                      })
                    }
                  >
                    Delete
                  </button>
                </div>
                {assignment.recentAnalyses !== undefined &&
                  assignment.recentAnalyses.length > 0 && (
                    <div className="assignment-history">
                      <div className="assignment-history-heading">
                        <strong>Recent analyses</strong>
                        <span>Latest {assignment.recentAnalyses.length} for this assignment</span>
                      </div>
                      <div className="assignment-history-list">
                        {assignment.recentAnalyses.map((run) => (
                          <Link
                            className="assignment-history-run"
                            key={run.id}
                            to={analysisRunPath(run.id, assignment.courseId)}
                          >
                            <span>
                              <strong>{runDateFormatter.format(new Date(run.createdAt))}</strong>
                              <small>{runStatusLabel(run.status)}</small>
                            </span>
                            <span className={`status-pill status-${run.status.toLowerCase()}`}>
                              {run.progress}%
                            </span>
                          </Link>
                        ))}
                      </div>
                    </div>
                  )}
              </article>
            ))}
          </div>
        )}
      </section>
    </Shell>
  );
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dialog = useRef<HTMLElement>(null);
  useEffect(() => {
    dialog.current?.focus();
  }, []);
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialog}
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <h2>{title}</h2>
          <button className="close-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </section>
    </div>
  );
}

function DeleteConfirmationDialog({
  type,
  name,
  isPending,
  error,
  onCancel,
  onConfirm,
}: {
  type: DeletionTarget['kind'];
  name: string;
  isPending: boolean;
  error?: string | undefined;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const isCourse = type === 'course';
  return (
    <Modal title={`Delete ${isCourse ? 'course' : 'assignment'}`} onClose={onCancel}>
      <div className="delete-dialog">
        <div className="delete-dialog-icon" aria-hidden="true">
          !
        </div>
        <p className="delete-dialog-kicker">This action cannot be undone</p>
        <p>
          Delete <strong>{name}</strong>?
        </p>
        <p className="delete-dialog-detail">
          {isCourse
            ? 'All assignments, uploaded ZIPs, student submissions, and analysis history in this course will be permanently removed.'
            : 'Its uploaded ZIP, student submissions, results, and analysis history will be permanently removed.'}
        </p>
        {error !== undefined && <div className="error">{error}</div>}
        <div className="modal-actions delete-dialog-actions">
          <button
            className="secondary-button"
            disabled={isPending}
            onClick={onCancel}
            type="button"
          >
            Cancel
          </button>
          <button
            className="danger-button delete-confirm-button"
            disabled={isPending}
            onClick={onConfirm}
          >
            {isPending ? 'Deleting…' : `Delete ${isCourse ? 'course' : 'assignment'}`}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function State({ title, detail, action }: { title: string; detail: string; action?: ReactNode }) {
  return (
    <section className="state">
      <div className="state-symbol">⌁</div>
      <h2>{title}</h2>
      <p>{detail}</p>
      {action}
    </section>
  );
}

function ThemeToggle({ isDark, onToggle }: { isDark: boolean; onToggle: () => void }) {
  return (
    <button
      aria-checked={isDark}
      aria-label={`Switch to ${isDark ? 'light' : 'dark'} theme`}
      className="theme-toggle"
      onClick={onToggle}
      role="switch"
      title={`Switch to ${isDark ? 'light' : 'dark'} theme`}
      type="button"
    >
      <span aria-hidden="true" className="theme-toggle-icon theme-toggle-sun">
        ☀
      </span>
      <span aria-hidden="true" className="theme-toggle-icon theme-toggle-moon">
        ☾
      </span>
      <span aria-hidden="true" className="theme-toggle-thumb" />
    </button>
  );
}

function CardSkeletons() {
  return (
    <div
      className="course-grid course-skeleton-grid"
      aria-busy="true"
      aria-label="Loading courses"
      aria-live="polite"
    >
      <CourseCardSkeleton />
      <CourseCardSkeleton />
      <CourseCardSkeleton />
    </div>
  );
}

function CourseCardSkeleton() {
  return (
    <div aria-hidden="true" className="course-card-skeleton">
      <span className="skeleton skeleton-icon" />
      <span className="skeleton skeleton-line skeleton-course-title" />
      <span className="skeleton skeleton-line skeleton-course-description" />
      <span className="skeleton skeleton-line skeleton-course-stat" />
      <span className="skeleton skeleton-line skeleton-course-link" />
    </div>
  );
}

function CourseDetailSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading course assignments"
      aria-live="polite"
      className="detail-skeleton"
    >
      <div className="detail-skeleton-heading">
        <span className="skeleton skeleton-line skeleton-back-link" />
        <span className="skeleton skeleton-line skeleton-kicker" />
        <span className="skeleton skeleton-line skeleton-page-title" />
        <span className="skeleton skeleton-line skeleton-page-description" />
      </div>
      <div className="assignment-list assignment-list-skeleton" aria-hidden="true">
        <AssignmentRowSkeleton />
        <AssignmentRowSkeleton />
        <AssignmentRowSkeleton />
      </div>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading analysis runs"
      aria-live="polite"
      className="overview-list overview-list-skeleton"
    >
      <OverviewRowSkeleton />
      <OverviewRowSkeleton />
      <OverviewRowSkeleton />
      <OverviewRowSkeleton />
    </div>
  );
}

function OverviewRowSkeleton() {
  return (
    <div aria-hidden="true" className="overview-run overview-run-skeleton">
      <div className="overview-skeleton-copy">
        <span className="skeleton skeleton-line skeleton-kicker" />
        <span className="skeleton skeleton-line skeleton-overview-title" />
        <span className="skeleton skeleton-line skeleton-overview-date" />
      </div>
      <span className="skeleton skeleton-badge" />
      <span className="skeleton skeleton-overview-link" />
    </div>
  );
}

function RunPageSkeleton() {
  return (
    <div
      aria-busy="true"
      aria-label="Loading analysis run"
      aria-live="polite"
      className="detail-skeleton"
    >
      <div className="detail-skeleton-heading">
        <span className="skeleton skeleton-line skeleton-back-link" />
        <span className="skeleton skeleton-line skeleton-kicker" />
        <span className="skeleton skeleton-line skeleton-page-title" />
      </div>
      <div className="run-jobs-list run-jobs-list-skeleton" aria-hidden="true">
        <RunJobSkeleton />
        <RunJobSkeleton />
        <RunJobSkeleton />
      </div>
    </div>
  );
}

function RunJobSkeleton() {
  return (
    <div className="run-job-skeleton">
      <span className="skeleton skeleton-badge" />
      <span className="skeleton skeleton-line skeleton-job-title" />
      <span className="skeleton skeleton-button" />
    </div>
  );
}

function AssignmentRowSkeleton() {
  return (
    <div className="assignment-row assignment-row-skeleton">
      <span className="skeleton skeleton-badge" />
      <div>
        <span className="skeleton skeleton-line skeleton-assignment-title" />
        <span className="skeleton skeleton-line skeleton-assignment-detail" />
      </div>
      <span className="skeleton skeleton-button" />
    </div>
  );
}

function LoadingScreen() {
  return (
    <main className="loading-screen">
      <span className="brand-mark">A</span>
      <p>Loading workspace…</p>
    </main>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="/login" element={<AuthPage mode="login" />} />
      <Route path="/register" element={<AuthPage mode="register" />} />
      <Route
        path="/overview"
        element={<Protected>{(user) => <OverviewPage user={user} />}</Protected>}
      />
      <Route
        path="/analysis-runs/:runId"
        element={<Protected>{(user) => <RunPage user={user} />}</Protected>}
      />
      <Route
        path="/courses"
        element={<Protected>{(user) => <CoursesPage user={user} />}</Protected>}
      />
      <Route
        path="/courses/:courseId"
        element={<Protected>{(user) => <CoursePage user={user} />}</Protected>}
      />
      <Route path="*" element={<Navigate to="/courses" replace />} />
    </Routes>
  );
}
