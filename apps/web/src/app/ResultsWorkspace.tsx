import { useMutation } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { type KeyboardEvent, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';

import { api, type ComparisonResult } from './api.js';
import { ComparisonWorkspace } from './ComparisonWorkspace.js';
import { algorithmLabel, formatPercent, riskForScore } from './similarity.js';

type EvidenceFragment = ComparisonResult['fragments'][number];

interface EvidenceGroup {
  fragment: EvidenceFragment;
  algorithms: string[];
}

function groupEvidenceFragments(fragments: EvidenceFragment[]): EvidenceGroup[] {
  const groups = new Map<string, EvidenceGroup>();
  for (const fragment of fragments) {
    const kind = fragment.evidence?.kind;
    if (kind !== 'shared-source-lines' && kind !== 'gst-tile') continue;
    const key = [
      kind,
      fragment.leftFilePath,
      fragment.leftStartLine,
      fragment.leftEndLine,
      fragment.rightFilePath,
      fragment.rightStartLine,
      fragment.rightEndLine,
    ].join(':');
    const current = groups.get(key);
    if (current === undefined) {
      groups.set(key, { fragment, algorithms: [fragment.algorithm] });
    } else if (!current.algorithms.includes(fragment.algorithm)) {
      current.algorithms.push(fragment.algorithm);
    }
  }
  return [...groups.values()];
}

export function ResultsWorkspace({ results }: { results: ComparisonResult[] }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = searchParams.get('view') === 'matrix' ? 'matrix' : 'pairs';
  const pairParam = searchParams.get('pair');
  const selectedId = pairParam === 'none' ? undefined : (pairParam ?? results[0]?.id);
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
  const selected =
    selectedId === undefined ? undefined : results.find((result) => result.id === selectedId);
  const selectedFragment = selected?.fragments.find(
    (fragment) =>
      fragment.id === searchParams.get('match') && fragment.evidence?.kind !== undefined,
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
      <div aria-label="Result view" className="result-tabs" onKeyDown={cycleTabs} role="tablist">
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
        <VirtualPairResults
          onSave={(result, label, comment) => review.mutate({ id: result.id, label, comment })}
          onSelect={(result) =>
            updateContext({
              pair: result.id === selectedId ? 'none' : result.id,
              match: undefined,
            })
          }
          onSelectFragment={(fragment) =>
            updateContext({
              match: fragment.id,
              leftFile: fragment.leftFilePath,
              rightFile: fragment.rightFilePath,
              algorithm: fragment.algorithm,
            })
          }
          results={results}
          reviewError={review.error instanceof Error ? review.error.message : undefined}
          reviewPending={review.isPending}
          reviews={reviews}
          selectedFragment={selectedFragment}
          selectedId={selected?.id}
        />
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

function VirtualPairResults({
  results,
  selectedId,
  selectedFragment,
  reviews,
  onSelect,
  onSelectFragment,
  onSave,
  reviewPending,
  reviewError,
}: {
  results: ComparisonResult[];
  selectedId: string | undefined;
  selectedFragment: ComparisonResult['fragments'][number] | undefined;
  reviews: Record<string, Pick<ComparisonResult, 'reviewLabel' | 'reviewComment'>>;
  onSelect: (result: ComparisonResult) => void;
  onSelectFragment: (fragment: ComparisonResult['fragments'][number]) => void;
  onSave: (result: ComparisonResult, label: string, comment: string) => void;
  reviewPending: boolean;
  reviewError: string | undefined;
}) {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  // TanStack Virtual owns DOM measurements outside React's memoization model.
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: results.length,
    getScrollElement: () => scrollElement,
    estimateSize: () => 86,
    overscan: 5,
  });

  return (
    <div className="pair-results" ref={setScrollElement} role="tabpanel">
      <div
        className="virtual-pair-list"
        style={{ height: `${String(virtualizer.getTotalSize())}px` }}
      >
        {virtualizer.getVirtualItems().map((row) => {
          const result = results[row.index];
          if (result === undefined) return null;
          const isSelected = result.id === selectedId;
          const current = reviews[result.id] ?? result;
          const reviewedResult = { ...result, ...current };
          const risk = riskForScore(result.overallScore);
          const evidenceGroups = groupEvidenceFragments(result.fragments);
          return (
            <div
              data-index={row.index}
              key={row.key}
              ref={virtualizer.measureElement}
              style={{ transform: `translateY(${String(row.start)}px)` }}
            >
              <article className={`pair-result ${isSelected ? 'selected' : ''}`}>
                <button
                  aria-pressed={isSelected}
                  className="pair-summary"
                  onClick={() => onSelect(result)}
                  type="button"
                >
                  <span>
                    <strong>
                      {result.leftSubmission.studentName} ↔ {result.rightSubmission.studentName}
                    </strong>
                    <small>{evidenceGroups.length} source fragment(s)</small>
                  </span>
                  <span className={`risk-pill risk-${risk.level}`}>
                    {formatPercent(result.overallScore)} · {risk.label}
                  </span>
                </button>
                {isSelected && (
                  <>
                    <PairDetails
                      error={reviewError}
                      isSaving={reviewPending}
                      onSave={(label, comment) => onSave(result, label, comment)}
                      onSelectFragment={onSelectFragment}
                      result={reviewedResult}
                      activeFragmentId={selectedFragment?.id}
                    />
                    <ComparisonWorkspace
                      key={selectedFragment?.id ?? 'no-fragment'}
                      result={reviewedResult}
                      {...(selectedFragment === undefined
                        ? {}
                        : { activeFragment: selectedFragment })}
                    />
                  </>
                )}
              </article>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function PairDetails({
  result,
  onSave,
  isSaving,
  error,
  onSelectFragment,
  activeFragmentId,
}: {
  result: ComparisonResult;
  onSave: (label: string, comment: string) => void;
  isSaving: boolean;
  error?: string | undefined;
  onSelectFragment: (fragment: ComparisonResult['fragments'][number]) => void;
  activeFragmentId: string | undefined;
}) {
  const evidenceGroups = groupEvidenceFragments(result.fragments);
  return (
    <div className="pair-details">
      <dl className="algorithm-scores" aria-label="Algorithm score breakdown">
        {Object.entries(result.algorithmScores).map(([algorithm, score]) => (
          <div key={algorithm}>
            <dt>{algorithmLabel(algorithm)}</dt>
            <dd>{formatPercent(score)}</dd>
          </div>
        ))}
      </dl>
      {evidenceGroups.length === 0 ? (
        <p>
          {result.fragments.length === 0
            ? 'No source fragment is available for these scores.'
            : 'Run the analysis again to generate source coordinates for this older result.'}
        </p>
      ) : (
        <>
          <p className="evidence-intro">
            Select a fragment to highlight its source lines on both sides.
          </p>
          <ol className="fragment-list">
            {evidenceGroups.map(({ fragment, algorithms }) => (
              <li key={fragment.id}>
                <button
                  aria-pressed={fragment.id === activeFragmentId}
                  onClick={() => onSelectFragment(fragment)}
                  type="button"
                >
                  <span className="fragment-location">
                    <code>
                      {fragment.leftFilePath}:{fragment.leftStartLine}–{fragment.leftEndLine}
                    </code>{' '}
                    ↔{' '}
                    <code>
                      {fragment.rightFilePath}:{fragment.rightStartLine}–{fragment.rightEndLine}
                    </code>
                  </span>
                  <span className="fragment-methods">
                    {fragment.evidence?.kind === 'gst-tile'
                      ? 'Matching token block'
                      : 'Shared source lines'}
                    {' · '}
                    {algorithms.map(algorithmLabel).join(', ')}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </>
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
          <option value="NEEDS_REVIEW">Needs investigation</option>
          <option value="ACCEPTABLE">Expected similarity</option>
          <option value="SUSPICIOUS">Reviewed: suspicious</option>
          <option value="CONFIRMED">Reviewed: confirmed</option>
        </select>
      </label>
      <label>
        <span>Reviewer comment</span>
        <textarea value={comment} onChange={(event) => setComment(event.target.value)} rows={1} />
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

function cycleTabs(event: KeyboardEvent<HTMLDivElement>): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const tabs = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
  const current = tabs.indexOf(event.target as HTMLButtonElement);
  if (current < 0 || tabs.length === 0) return;
  event.preventDefault();
  const direction = event.key === 'ArrowRight' ? 1 : -1;
  tabs[(current + direction + tabs.length) % tabs.length]?.focus();
}
