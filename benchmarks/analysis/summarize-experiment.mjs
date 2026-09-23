import { readFile } from 'node:fs/promises';

const run = JSON.parse(await readFile(process.argv[2], 'utf8'));
const rows = run.rawResults;
if (!Array.isArray(rows)) throw new Error('rawResults must be an array.');
const byAlgorithm = new Map();
for (const row of rows) {
  const metric = byAlgorithm.get(row.algorithm) ?? { tp: 0, fp: 0, fn: 0 };
  if (row.predicted && row.label === 'positive') metric.tp++;
  if (row.predicted && row.label !== 'positive') metric.fp++;
  if (!row.predicted && row.label === 'positive') metric.fn++;
  byAlgorithm.set(row.algorithm, metric);
}
const summary = [...byAlgorithm].map(([algorithm, metric]) => {
  const precision = metric.tp / Math.max(1, metric.tp + metric.fp);
  const recall = metric.tp / Math.max(1, metric.tp + metric.fn);
  return {
    algorithm,
    precision,
    recall,
    f1: (2 * precision * recall) / Math.max(1e-12, precision + recall),
  };
});
console.log(JSON.stringify(summary, null, 2));
