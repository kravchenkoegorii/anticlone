import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';

import { api, type AnalysisRun, type Assignment } from './api.js';
import { algorithmLabel } from './similarity.js';

const terminal = new Set(['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELED']);

function elapsedTime(startedAt: string | null, now: number): string | undefined {
  if (startedAt === null) return undefined;
  const seconds = Math.max(0, Math.floor((now - new Date(startedAt).getTime()) / 1_000));
  return seconds < 60
    ? `${String(seconds)}s elapsed`
    : `${String(Math.floor(seconds / 60))}m ${String(seconds % 60)}s elapsed`;
}

export function AnalysisDialog({
  assignment,
  onClose,
}: {
  assignment: Assignment;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLElement>(null);
  const [representation, setRepresentation] = useState('tokens');
  const [scope, setScope] = useState('project');
  const [candidateStrategy, setCandidateStrategy] = useState('all-pairs');
  const [limits, setLimits] = useState({
    lcsMaxTokens: '600',
    gstMaxTokens: '1200',
    treeEditMaxNodes: '500',
  });
  const [run, setRun] = useState<AnalysisRun>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [connection, setConnection] = useState<'connecting' | 'live' | 'reconnecting'>(
    'connecting',
  );
  const [now, setNow] = useState(() => Date.now());
  const runId = run?.id;
  const runStatus = run?.status;

  useEffect(() => {
    if (runId === undefined || runStatus === undefined || terminal.has(runStatus)) return;
    let active = true;
    const refresh = async () => {
      try {
        const next = await api<AnalysisRun>(`/analysis-runs/${runId}`);
        if (active) setRun(next);
      } catch {
        // Polling retries transient failures while the SSE connection reconnects.
      }
    };
    const source = new EventSource(`/v1/analysis-runs/${runId}/events`, {
      withCredentials: true,
    });
    source.onopen = () => setConnection('live');
    source.onerror = () => setConnection('reconnecting');
    const update = () => void refresh();
    for (const event of [
      'run.status',
      'progress',
      'result.available',
      'run.completed',
      'run.failed',
    ]) {
      source.addEventListener(event, update);
    }
    const timer = window.setInterval(() => void refresh(), 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
      source.close();
    };
  }, [runId, runStatus]);

  useEffect(() => {
    if (runStatus === undefined || terminal.has(runStatus)) return undefined;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [runStatus]);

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

  async function start() {
    const budgets = Object.fromEntries(
      Object.entries(limits).map(([key, value]) => [
        key,
        value.trim() === '' ? NaN : Number(value),
      ]),
    );
    if (Object.values(budgets).some((value) => !Number.isSafeInteger(value) || value < 0)) {
      setError('Enter a non-negative whole number for each algorithm limit.');
      return;
    }
    setBusy(true);
    setError(undefined);
    try {
      setRun(
        await api<AnalysisRun>(`/assignments/${assignment.id}/analysis-runs`, {
          method: 'POST',
          body: JSON.stringify({ representation, scope, candidateStrategy, ...budgets }),
        }),
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Analysis could not be started.');
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    if (run === undefined) return;
    setRun(
      await api<AnalysisRun>(`/analysis-runs/${run.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({}),
      }),
    );
  }

  return (
    <div className="modal-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialog}
        className="modal analysis-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Analyze ${assignment.name}`}
        tabIndex={-1}
        onKeyDown={(event) => {
          if (event.key === 'Escape') onClose();
        }}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <p className="kicker">All 8 methods run automatically</p>
            <h2>Analyze {assignment.name}</h2>
          </div>
          <button className="close-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        {run === undefined ? (
          <div className="analysis-start">
            <p className="analysis-intro">
              Starting a run creates 8 independent algorithm jobs. The settings below are shared by
              every job; you can follow each algorithm’s progress separately after launch.
            </p>
            <label className="field">
              <span>Shared code representation</span>
              <select
                value={representation}
                onChange={(event) => setRepresentation(event.target.value)}
              >
                <option value="tokens">Lexical tokens</option>
                <option value="formatted">Formatted, comment-free text</option>
                <option value="blind">Blind identifier normalization</option>
                <option value="consistent">Consistent identifier normalization</option>
                <option value="syntax">Syntax tree</option>
                <option value="raw">Raw text</option>
              </select>
              <small>The assignment language applies to every submission in this run.</small>
            </label>
            <label className="field">
              <span>Shared candidate search</span>
              <select
                value={candidateStrategy}
                onChange={(event) => setCandidateStrategy(event.target.value)}
              >
                <option value="all-pairs">All pairs (exact baseline)</option>
                <option value="inverted-fingerprints">Inverted fingerprints (faster)</option>
                <option value="minhash-lsh">MinHash + LSH (research filter)</option>
              </select>
              <small>All pairs is exact; fingerprints reduce comparisons on larger groups.</small>
            </label>
            <label className="field">
              <span>Shared comparison scope</span>
              <select value={scope} onChange={(event) => setScope(event.target.value)}>
                <option value="project">Whole project</option>
                <option value="file">Matching file paths</option>
                <option value="function">Functions and methods</option>
              </select>
            </label>
            <fieldset className="analysis-limits">
              <legend>Algorithm limits</legend>
              <small>
                Positive limits compare a prefix of each input. Enter 0 for the full input.
              </small>
              {(
                [
                  ['lcsMaxTokens', 'LCS token limit'],
                  ['gstMaxTokens', 'Greedy String Tiling token limit'],
                  ['treeEditMaxNodes', 'AST sequence edit distance node limit'],
                ] as const
              ).map(([key, label]) => (
                <label className="field" key={key}>
                  <span>{label}</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    value={limits[key]}
                    onChange={(event) => setLimits({ ...limits, [key]: event.target.value })}
                  />
                </label>
              ))}
            </fieldset>
            {error !== undefined && <div className="error">{error}</div>}
            <div className="modal-actions">
              <button className="secondary-button" onClick={onClose}>
                Cancel
              </button>
              <button className="primary-button" disabled={busy} onClick={() => void start()}>
                {busy ? 'Starting…' : 'Start analysis'}
              </button>
            </div>
          </div>
        ) : (
          <div className="analysis-run">
            <div className="analysis-status">
              <div className="analysis-status-header">
                <span className={`status-pill status-${run.status.toLowerCase()}`}>
                  {run.status.replace('_', ' ')}
                </span>
                <strong>{run.progress}% overall</strong>
              </div>
              <div
                className="progress-track"
                aria-label={`${String(run.progress)} percent complete`}
              >
                <span style={{ width: `${String(run.progress)}%` }} />
              </div>
              <div className="analysis-status-meta">
                <small>{run.jobs.length} algorithm jobs</small>
                {!terminal.has(run.status) && (
                  <small aria-live="polite" className="live-connection">
                    {connection === 'live'
                      ? 'Live updates connected'
                      : connection === 'reconnecting'
                        ? 'Reconnecting to live updates…'
                        : 'Connecting to live updates…'}
                  </small>
                )}
              </div>
            </div>

            <ol className="analysis-job-list" aria-label="Algorithm job progress">
              {run.jobs.map((job) => {
                const completed = job.status === 'SUCCEEDED';
                const failed = job.status === 'FAILED' || job.status === 'CANCELED';
                const running = job.status === 'RUNNING';
                const progress = completed ? 100 : job.progress;
                const timing =
                  job.durationMs === null
                    ? running
                      ? elapsedTime(job.startedAt, now)
                      : job.status === 'QUEUED'
                        ? 'Waiting in queue'
                        : job.status.replaceAll('_', ' ').toLowerCase()
                    : `${String(job.durationMs)} ms`;
                return (
                  <li className="analysis-job" key={job.id}>
                    <span
                      aria-hidden="true"
                      className={`job-indicator ${completed ? 'completed' : failed ? 'failed' : running ? 'running' : 'pending'}`}
                    >
                      {completed ? '✓' : failed ? '!' : running ? '•' : '✓'}
                    </span>
                    <div className="analysis-job-copy">
                      <strong>{algorithmLabel(job.algorithm)}</strong>
                      <small>
                        {timing}
                        {(job.truncatedPairs ?? 0) > 0 &&
                          ` · ${String(job.truncatedPairs)} pairs used prefixes`}
                      </small>
                    </div>
                    <div className="analysis-job-progress">
                      <strong>{progress}%</strong>
                      <span
                        className={`job-state ${completed ? 'completed' : failed ? 'failed' : ''}`}
                      >
                        {completed
                          ? 'Done'
                          : failed
                            ? job.status.toLowerCase()
                            : running
                              ? 'Running'
                              : 'Queued'}
                      </span>
                    </div>
                  </li>
                );
              })}
            </ol>

            {run.status === 'COMPLETED' && (
              <div className="analysis-complete">
                <div>
                  <h3>Completed</h3>
                  <p>Open the full workspace to review pairs, highlighted code, and the matrix.</p>
                </div>
                <div className="analysis-complete-actions">
                  <Link
                    className="primary-button compact button-link"
                    to={`/analysis-runs/${run.id}?fromCourse=${encodeURIComponent(assignment.courseId)}`}
                  >
                    View full results
                  </Link>
                  <div className="report-links" aria-label="Export report">
                    <a href={`/v1/analysis-runs/${run.id}/export/csv`}>CSV</a>
                    <a href={`/v1/analysis-runs/${run.id}/export/html`}>HTML</a>
                    <a href={`/v1/analysis-runs/${run.id}/export/pdf`}>PDF</a>
                  </div>
                </div>
              </div>
            )}

            <div className="modal-actions">
              {!terminal.has(run.status) && (
                <button className="danger-button" onClick={() => void cancel()}>
                  Cancel run
                </button>
              )}
              <button className="primary-button" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
