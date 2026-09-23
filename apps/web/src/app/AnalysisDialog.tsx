import { useEffect, useState } from 'react';

import { api, type AnalysisRun, type Assignment } from './api.js';
import { ResultsWorkspace } from './ResultsWorkspace.js';

const terminal = new Set(['COMPLETED', 'PARTIALLY_COMPLETED', 'FAILED', 'CANCELED']);

export function AnalysisDialog({
  assignment,
  onClose,
}: {
  assignment: Assignment;
  onClose: () => void;
}) {
  const [representation, setRepresentation] = useState('tokens');
  const [scope, setScope] = useState('project');
  const [candidateStrategy, setCandidateStrategy] = useState('all-pairs');
  const [run, setRun] = useState<AnalysisRun>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [connection, setConnection] = useState<'connecting' | 'live' | 'reconnecting'>(
    'connecting',
  );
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

  async function start() {
    setBusy(true);
    setError(undefined);
    try {
      setRun(
        await api<AnalysisRun>(`/assignments/${assignment.id}/analysis-runs`, {
          method: 'POST',
          body: JSON.stringify({ representation, scope, candidateStrategy }),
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
        className="modal analysis-modal"
        role="dialog"
        aria-modal="true"
        aria-label={`Analyze ${assignment.name}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <div className="modal-header">
          <div>
            <p className="kicker">Eight explainable methods</p>
            <h2>Analyze {assignment.name}</h2>
          </div>
          <button className="close-button" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>

        {run === undefined ? (
          <div className="analysis-start">
            <label className="field">
              <span>Code representation</span>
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
              <span>Candidate search</span>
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
              <span>Comparison scope</span>
              <select value={scope} onChange={(event) => setScope(event.target.value)}>
                <option value="project">Whole project</option>
                <option value="file">Matching file paths</option>
                <option value="function">Functions and methods</option>
              </select>
            </label>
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
              <div>
                <span className={`status-pill status-${run.status.toLowerCase()}`}>
                  {run.status.replace('_', ' ')}
                </span>
                <strong>{run.progress}%</strong>
              </div>
              <div
                className="progress-track"
                aria-label={`${String(run.progress)} percent complete`}
              >
                <span style={{ width: `${String(run.progress)}%` }} />
              </div>
              <small>Run {run.id}</small>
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

            {run.jobs.map((job) => (
              <div className="analysis-job" key={job.id}>
                <div>
                  <strong>{job.algorithm.replaceAll('_', ' ')}</strong>
                  <span>{job.status}</span>
                </div>
                <small>
                  Attempt {job.attempt}
                  {job.durationMs === null ? '' : ` · ${String(job.durationMs)} ms`}
                </small>
              </div>
            ))}

            {run.status === 'COMPLETED' && (
              <div className="analysis-results">
                <div className="results-heading">
                  <h3>Pair results</h3>
                  <div className="report-links" aria-label="Export report">
                    <a href={`/v1/analysis-runs/${run.id}/export/csv`}>CSV</a>
                    <a href={`/v1/analysis-runs/${run.id}/export/html`}>HTML</a>
                    <a href={`/v1/analysis-runs/${run.id}/export/pdf`}>PDF</a>
                  </div>
                </div>
                <ResultsWorkspace results={run.results} />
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
