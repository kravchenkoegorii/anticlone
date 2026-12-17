import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { availableParallelism, cpus, totalmem } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../../', import.meta.url));
const benchmark = join(root, 'benchmarks');
const corpus = join(benchmark, 'corpus-v1');
const generated = join(benchmark, 'generated');
const [split = 'validation', nodeLimitArg, ...extra] = process.argv.slice(2);
const nodeLimitValue = nodeLimitArg?.match(/^--ted-max-nodes=([0-9]+)$/)?.[1];
const exactTreeNodeLimit = nodeLimitValue === undefined ? undefined : Number(nodeLimitValue);
if (
  extra.length > 0 ||
  (nodeLimitArg !== undefined &&
    (exactTreeNodeLimit === undefined || !Number.isSafeInteger(exactTreeNodeLimit)))
) {
  throw new Error(
    'Usage: pnpm experiment:compare [split] [--ted-max-nodes=<non-negative integer>]',
  );
}
const manifest = JSON.parse(await readFile(join(corpus, 'manifest.json'), 'utf8'));
if (!Object.hasOwn(manifest.splits, split)) throw new Error(`Unknown split: ${split}`);

const cases = JSON.parse(await readFile(join(generated, 'cases.json'), 'utf8')).filter(
  (item) => item.split === split,
);
if (cases.length === 0) throw new Error(`No labeled cases for ${split}.`);

const languages = new Map(manifest.assignments.map(({ id, language }) => [id, language]));
const sourcePaths = new Map();
const pairs = cases.map((item) => {
  const language = languages.get(item.assignmentId);
  if (item.label === 'positive') {
    sourcePaths.set(item.baseId, { directory: join(corpus, 'base', item.baseId), language });
    sourcePaths.set(item.id, { directory: join(generated, item.id), language });
    return {
      id: item.id,
      left: item.baseId,
      right: item.id,
      label: item.label,
      mutation: item.transformations[0]?.family,
    };
  }
  for (const id of [item.leftBaseId, item.rightBaseId]) {
    sourcePaths.set(id, { directory: join(corpus, 'base', id), language });
  }
  return { id: item.id, left: item.leftBaseId, right: item.rightBaseId, label: item.label };
});

const sources = await Promise.all(
  [...sourcePaths].map(async ([id, { directory, language }]) => ({
    id,
    language,
    files: await Promise.all(
      (await readdir(directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
        .sort()
        .map(async (path) => ({
          path,
          content: (await readFile(join(directory, path))).toString('base64'),
        })),
    ),
  })),
);
const input = JSON.stringify({ sources, pairs, exactTreeNodeLimit });
const inputSha256 = createHash('sha256').update(input).digest('hex');
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim();
const workingTreeDirty =
  execFileSync('git', ['status', '--porcelain'], {
    cwd: root,
    encoding: 'utf8',
  }).trim() !== '';
const measured = JSON.parse(
  execFileSync('go', ['run', './cmd/experiment'], {
    cwd: join(root, 'apps/analyzer-go'),
    input,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  }),
);
const timestamp = new Date().toISOString();
const output = join(benchmark, 'raw');
await mkdir(output, { recursive: true });
const filename = join(output, `variants-${split}-${timestamp.replaceAll(':', '-')}.json`);
await writeFile(
  filename,
  `${JSON.stringify(
    {
      schemaVersion: 1,
      status: 'COMPLETED',
      manifest: { name: 'comparison-variants', datasetVersion: manifest.datasetVersion, split },
      gitRevision: revision,
      workingTreeDirty,
      inputSha256,
      timestamp,
      hardware: {
        platform: process.platform,
        arch: process.arch,
        cpu: cpus()[0]?.model,
        availableParallelism: availableParallelism(),
        memoryBytes: totalmem(),
      },
      ...measured,
    },
    null,
    2,
  )}\n`,
  { flag: 'wx' },
);
console.log(
  `Measured ${pairs.length} labeled pairs (${measured.rawResults.length} rows).\n${filename}`,
);
