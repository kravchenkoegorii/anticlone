import { useMutation } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { api, type ComparisonResult } from './api.js';
import { ComparisonWorkspace } from './ComparisonWorkspace.js';
import { formatPercent, riskForScore } from './similarity.js';

export function ResultsWorkspace({ results }: { results: ComparisonResult[] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'matrix' ? 'matrix' : 'pairs';
  const selectedId = searchParams.get('pair') ?? results[0]?.id;
  const [reviews, setReviews] = useState<
    Record<string, Pick<ComparisonResult, 'reviewLabel' | 'reviewComment'>>
  >({});
  const review = useMutation({
    mutationFn: ({ id, label, comment }: { id: string; label: string; comment: string }) =>
      api<ComparisonResult>(`/comparison-results/${id}/review`, {
        method: 'PATCH',
        body: JSON.stringify({ label, comment }),
      }),
    onSuccess: (result) =>
      setReviews((current) => ({
        ...current,
        [result.id]: { reviewLabel: result.reviewLabel, reviewComment: result.reviewComment },
      })),
  });
  const selected = results.find((result) => result.id === selectedId) ?? results[0];
  const selectedFragment = selected?.fragments.find(
    (fragment) => fragment.id === searchParams.get('match'),
  );

  function updateContext(changes: Record<string, string | undefined>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(changes)) {
      if (value === undefined) next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next);
  }
  const students = useMemo(() => {
    const unique = new Map<string, ComparisonResult['leftSubmission']>();
    for (const result of results) {
      unique.set(result.leftSubmission.id, result.leftSubmission);
      unique.set(result.rightSubmission.id, result.rightSubmission);
    }
    return [...unique.values()].toSorted((a, b) => a.studentName.localeCompare(b.studentName));
  }, [results]);
  const matrix = useMemo(() => {
    const scores = new Map<string, number>();
    for (const result of results) {
      scores.set(pairKey(result.leftSubmission.id, result.rightSubmission.id), result.overallScore);
    }
    return scores;
  }, [results]);

  if (results.length === 0) {
    return <p className="result-empty">No candidate pairs were produced by this run.</p>;
  }

  return (
    <section className="results-workspace" aria-label="Analysis results">
      <div className="result-tabs" role="tablist" aria-label="Result view">
        <button
          aria-selected={view === 'pairs'}
          className={view === 'pairs' ? 'active' : ''}
          onClick={() => updateContext({ view: undefined })}
          role="tab"
          type="button"
        >
          Pairs
        </button>
        <button
          aria-selected={view === 'matrix'}
          className={view === 'matrix' ? 'active' : ''}
          onClick={() => updateContext({ view: 'matrix' })}
          role="tab"
          type="button"
        >
          Matrix
        </button>
      </div>

      {view === 'pairs' ? (
        <div className="pair-results" role="tabpanel">
          {results.map((result) => {
            const risk = riskForScore(result.overallScore);
            const isSelected = result.id === selected?.id;
            const current = reviews[result.id] ?? result;
            return (
              <article className={`pair-result ${isSelected ? 'selected' : ''}`} key={result.id}>
                <button
                  aria-pressed={isSelected}
                  className="pair-summary"
                  onClick={() => updateContext({ pair: result.id, match: undefined })}
                  type="button"
                >
                  <span>
                    <strong>
                      {result.leftSubmission.studentName} ↔ {result.rightSubmission.studentName}
                    </strong>
                    <small>{result.fragments.length} evidence fragment(s)</small>
                  </span>
                  <span className={`risk-pill risk-${risk.level}`}>
                    {formatPercent(result.overallScore)} · {risk.label}
                  </span>
                </button>
                {isSelected && (
                  <>
                    <PairDetails
                      error={review.error instanceof Error ? review.error.message : undefined}
                      isSaving={review.isPending}
                      onSave={(label, comment) => review.mutate({ id: result.id, label, comment })}
                      onSelectFragment={(fragment) =>
                        updateContext({
                          match: fragment.id,
                          leftFile: fragment.leftFilePath,
                          rightFile: fragment.rightFilePath,
                          algorithm: fragment.algorithm,
                        })
                      }
                      result={{ ...result, ...current }}
                    />
                    <ComparisonWorkspace
                      key={selectedFragment?.id ?? 'no-fragment'}
                      result={{ ...result, ...current }}
                      {...(selectedFragment === undefined
                        ? {}
                        : { activeFragment: selectedFragment })}
                    />
                  </>
                )}
              </article>
            );
          })}
        </div>
      ) : (
        <div className="matrix-wrap" role="tabpanel">
          <table className="similarity-matrix">
            <caption>Overall similarity matrix</caption>
            <thead>
              <tr>
                <th scope="col">Student</th>
                {students.map((student) => (
                  <th key={student.id} scope="col" title={student.studentName}>
                    {student.studentName}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {students.map((left) => (
                <tr key={left.id}>
                  <th scope="row">{left.studentName}</th>
                  {students.map((right) => {
                    const score =
                      left.id === right.id ? undefined : matrix.get(pairKey(left.id, right.id));
                    const result = results.find(
                      (item) =>
                        pairKey(item.leftSubmission.id, item.rightSubmission.id) ===
                        pairKey(left.id, right.id),
                    );
                    return (
                      <td key={right.id}>
                        {score === undefined ? (
                          <span className="matrix-empty">—</span>
                        ) : (
                          <button
                            aria-label={`${left.studentName} and ${right.studentName}: ${formatPercent(score)}`}
                            className={`matrix-cell risk-${riskForScore(score).level}`}
                            onClick={() => {
                              updateContext({
                                pair: result?.id,
                                match: undefined,
                                view: undefined,
                              });
                            }}
                            type="button"
                          >
                            {formatPercent(score)}
                          </button>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function PairDetails({
  result,
  onSave,
  isSaving,
  error,
  onSelectFragment,
}: {
  result: ComparisonResult;
  onSave: (label: string, comment: string) => void;
  isSaving: boolean;
  error?: string | undefined;
  onSelectFragment: (fragment: ComparisonResult['fragments'][number]) => void;
}) {
  return (
    <div className="pair-details">
      <dl className="algorithm-scores" aria-label="Algorithm score breakdown">
        {Object.entries(result.algorithmScores).map(([algorithm, score]) => (
          <div key={algorithm}>
            <dt>{algorithm.replaceAll('_', ' ')}</dt>
            <dd>{formatPercent(score)}</dd>
          </div>
        ))}
      </dl>
      {result.fragments.length === 0 ? (
        <p>No exact normalized fragment is available for this representation.</p>
      ) : (
        <ol className="fragment-list">
          {result.fragments.map((fragment) => (
            <li key={fragment.id}>
              <button onClick={() => onSelectFragment(fragment)} type="button">
                <code>
                  {fragment.leftFilePath}:{fragment.leftStartLine}–{fragment.leftEndLine}
                </code>{' '}
                ↔{' '}
                <code>
                  {fragment.rightFilePath}:{fragment.rightStartLine}–{fragment.rightEndLine}
                </code>
              </button>
            </li>
          ))}
        </ol>
      )}
      <ReviewEditor
        error={error}
        initialComment={result.reviewComment ?? ''}
        initialLabel={result.reviewLabel ?? 'NEEDS_REVIEW'}
        isSaving={isSaving}
        onSave={onSave}
      />
    </div>
  );
}

function ReviewEditor({
  initialLabel,
  initialComment,
  onSave,
  isSaving,
  error,
}: {
  initialLabel: string;
  initialComment: string;
  onSave: (label: string, comment: string) => void;
  isSaving: boolean;
  error?: string | undefined;
}) {
  const [label, setLabel] = useState(initialLabel);
  const [comment, setComment] = useState(initialComment);
  return (
    <div className="review-editor">
      <label>
        <span>Review label</span>
        <select value={label} onChange={(event) => setLabel(event.target.value)}>
          <option value="NEEDS_REVIEW">Needs review</option>
          <option value="ACCEPTABLE">Acceptable</option>
          <option value="SUSPICIOUS">Suspicious</option>
          <option value="CONFIRMED">Confirmed</option>
        </select>
      </label>
      <label>
        <span>Reviewer comment</span>
        <textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={2} />
      </label>
      {error !== undefined && <p className="error">{error}</p>}
      <button disabled={isSaving} onClick={() => onSave(label, comment)} type="button">
        {isSaving ? 'Saving…' : 'Save review'}
      </button>
    </div>
  );
}

function pairKey(left: string, right: string): string {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}
