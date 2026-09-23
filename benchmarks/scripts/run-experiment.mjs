import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const manifestPath = resolve(process.argv[2] ?? join(root, 'experiments', 'pilot.json'));
const manifestText = await readFile(manifestPath, 'utf8');
const manifest = JSON.parse(manifestText);
if (manifest.calibration === true && manifest.split === 'test') {
  throw new Error('Calibration on the frozen test split is forbidden.');
}
if (!Array.isArray(manifest.algorithms) || manifest.algorithms.length === 0) {
  throw new Error('Experiment manifest must select at least one algorithm.');
}
const provenance = JSON.parse(await readFile(join(root, 'generated', 'provenance.json'), 'utf8'));
if (provenance.datasetVersion !== manifest.datasetVersion) {
  throw new Error('Experiment datasetVersion does not match generated corpus provenance.');
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const run = {
  schemaVersion: 1,
  runId: createHash('sha256').update(`${manifestText}:${revision}`).digest('hex').slice(0, 16),
  manifest,
  manifestSha256: createHash('sha256').update(manifestText).digest('hex'),
  corpus: provenance,
  gitRevision: revision,
  hardware: { platform: process.platform, arch: process.arch, cpus: 1 },
  startedAt: new Date().toISOString(),
  status: 'READY_FOR_EXECUTION',
  rawResults: [],
};
const output = join(root, 'raw');
await mkdir(output, { recursive: true });
await writeFile(join(output, `${run.runId}.json`), `${JSON.stringify(run, null, 2)}\n`);
console.log(`Prepared reproducible experiment ${run.runId}.`);
