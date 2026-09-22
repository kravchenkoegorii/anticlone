import { useMemo, useState } from 'react';

import type { ComparisonResult } from './api.js';
import { formatPercent, riskForScore } from './similarity.js';

export function ResultsWorkspace({ results }: { results: ComparisonResult[] }) {
  const [view, setView] = useState<'pairs' | 'matrix'>('pairs');
  const [selectedId, setSelectedId] = useState<string | undefined>(results[0]?.id);
  const selected = results.find((result) => result.id === selectedId) ?? results[0];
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
          onClick={() => setView('pairs')}
          role="tab"
          type="button"
        >
          Pairs
        </button>
        <button
          aria-selected={view === 'matrix'}
          className={view === 'matrix' ? 'active' : ''}
          onClick={() => setView('matrix')}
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
            return (
              <article className={`pair-result ${isSelected ? 'selected' : ''}`} key={result.id}>
                <button
                  aria-pressed={isSelected}
                  className="pair-summary"
                  onClick={() => setSelectedId(result.id)}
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
                {isSelected && <PairDetails result={result} />}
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
                              setSelectedId(result?.id);
                              setView('pairs');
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

function PairDetails({ result }: { result: ComparisonResult }) {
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
              <code>
                {fragment.leftFilePath}:{fragment.leftStartLine}–{fragment.leftEndLine}
              </code>{' '}
              ↔{' '}
              <code>
                {fragment.rightFilePath}:{fragment.rightStartLine}–{fragment.rightEndLine}
              </code>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function pairKey(left: string, right: string): string {
  return left < right ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}
