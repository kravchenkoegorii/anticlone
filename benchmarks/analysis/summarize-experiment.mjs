import { readFile } from 'node:fs/promises';

const run = JSON.parse(await readFile(process.argv[2], 'utf8'));
const rows = run.rawResults;
if (!Array.isArray(rows)) throw new Error('rawResults must be an array.');
const threshold = Number(run.manifest?.parameters?.threshold ?? 0.7);
if (!Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
  throw new Error('Experiment threshold must be a number from 0 to 1.');
}

function isPositive(row) {
  return row.label === 'positive';
}

function score(row) {
  return typeof row.score === 'number' && Number.isFinite(row.score)
    ? row.score
    : row.predicted === true
      ? 1
      : 0;
}

function classification(entries, cutoff) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;
  for (const row of entries) {
    const predicted = score(row) >= cutoff;
    if (predicted && isPositive(row)) tp += 1;
    else if (predicted) fp += 1;
    else if (isPositive(row)) fn += 1;
    else tn += 1;
  }
  const precision = tp / Math.max(1, tp + fp);
  const recall = tp / Math.max(1, tp + fn);
  return {
    samples: entries.length,
    tp,
    fp,
    fn,
    tn,
    precision,
    recall,
    f1: (2 * precision * recall) / Math.max(1e-12, precision + recall),
  };
}

function curve(entries) {
  const cutoffs = [...new Set(entries.map(score))].sort((left, right) => right - left);
  return [Infinity, ...cutoffs, -Infinity].map((cutoff) => ({
    cutoff,
    ...classification(entries, cutoff),
  }));
}

function auc(points, x, y) {
  return points
    .slice(1)
    .reduce(
      (area, point, index) =>
        area + Math.abs(point[x] - points[index][x]) * ((point[y] + points[index][y]) / 2),
      0,
    );
}

function summarize(entries) {
  const fixed = classification(entries, threshold);
  const points = curve(entries).map((point) => ({
    ...point,
    falsePositiveRate: point.fp / Math.max(1, point.fp + point.tn),
  }));
  const orderedPr = [...points].sort((left, right) => left.recall - right.recall);
  const orderedRoc = [...points].sort(
    (left, right) => left.falsePositiveRate - right.falsePositiveRate,
  );
  return {
    ...fixed,
    threshold,
    prAuc: auc(orderedPr, 'recall', 'precision'),
    rocAuc: auc(orderedRoc, 'falsePositiveRate', 'recall'),
  };
}

const byAlgorithm = new Map();
for (const row of rows) {
  if (typeof row.algorithm !== 'string' || row.algorithm.length === 0) {
    throw new Error('Every raw result must have an algorithm.');
  }
  const grouped = byAlgorithm.get(row.algorithm) ?? [];
  grouped.push(row);
  byAlgorithm.set(row.algorithm, grouped);
}

const algorithms = [...byAlgorithm.entries()].map(([algorithm, algorithmRows]) => {
  const scoredRows = algorithmRows.filter((row) => row.skipped !== true);
  const byLanguage = Map.groupBy(scoredRows, (row) => row.language ?? 'UNSPECIFIED');
  const languageMetrics = Object.fromEntries(
    [...byLanguage.entries()].map(([language, languageRows]) => [
      language,
      summarize(languageRows),
    ]),
  );
  const languageValues = Object.values(languageMetrics);
  const macroAverage =
    languageValues.length === 0
      ? undefined
      : Object.fromEntries(
          ['precision', 'recall', 'f1', 'prAuc', 'rocAuc'].map((metric) => [
            metric,
            languageValues.reduce((total, entry) => total + entry[metric], 0) /
              languageValues.length,
          ]),
        );
  return {
    algorithm,
    comparedPairs: scoredRows.length,
    skippedPairs: algorithmRows.length - scoredRows.length,
    truncatedPairs: scoredRows.filter((row) => row.truncated === true).length,
    comparisonMs: algorithmRows.reduce((total, row) => total + (row.compareNs ?? 0), 0) / 1e6,
    overall: scoredRows.length === 0 ? undefined : summarize(scoredRows),
    byLanguage: languageMetrics,
    macroAverage,
  };
});

console.log(JSON.stringify({ threshold, algorithms }, null, 2));
