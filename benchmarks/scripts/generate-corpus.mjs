import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const corpus = join(root, 'corpus-v1');
const output = join(root, 'generated');
const manifest = JSON.parse(await readFile(join(corpus, 'manifest.json'), 'utf8'));

const splitByAssignment = new Map();
for (const [split, assignmentIds] of Object.entries(manifest.splits)) {
  for (const assignmentId of assignmentIds) {
    if (splitByAssignment.has(assignmentId))
      throw new Error(`Split leakage: ${assignmentId} is assigned twice.`);
    splitByAssignment.set(assignmentId, split);
  }
}

function random(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
}

const operations = {
  'format-comments': ['reformat', 'insert-comment'],
  'blind-rename': ['rename-identifier-without-consistency'],
  'consistent-rename': ['rename-identifiers-consistently'],
  'literal-change': ['change-non-semantic-literal'],
  'dead-code': ['insert-unreachable-helper'],
  'partial-copy': ['copy-contiguous-fragment'],
};

function mutate(source, family, seed) {
  if (family === 'format-comments') return `// synthetic formatting mutation ${seed}\n${source}`;
  if (family === 'blind-rename') return source.replace(/\b(result|output|count)\b/g, `v${seed}`);
  if (family === 'consistent-rename')
    return source.replace(/\b(items|notes|inputs)\b/g, `records${seed}`);
  if (family === 'literal-change') return source.replace(/\b10\b/g, '11');
  if (family === 'dead-code') return `${source}\n// synthetic dead-code marker ${seed}\n`;
  return source.slice(0, Math.max(1, Math.floor(source.length * 0.6)));
}

async function baseFiles(baseId) {
  const directory = join(corpus, 'base', baseId);
  const names = await readdir(directory);
  return Promise.all(
    names.map(async (name) => ({ name, content: await readFile(join(directory, name), 'utf8') })),
  );
}

await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
const records = [];
for (const assignment of manifest.assignments) {
  const split = splitByAssignment.get(assignment.id);
  if (split === undefined) throw new Error(`Assignment ${assignment.id} has no split.`);
  await readFile(join(corpus, assignment.starterTemplate), 'utf8');
  for (const baseId of assignment.bases) {
    for (const seed of manifest.seeds) {
      const next = random(seed);
      for (const family of manifest.mutationFamilies) {
        const operation = operations[family][Math.floor(next() * operations[family].length)];
        const id = `${baseId}-${family}-${seed}`;
        const files = await baseFiles(baseId);
        await mkdir(join(output, id), { recursive: true });
        await Promise.all(
          files.map((file) =>
            writeFile(join(output, id, file.name), mutate(file.content, family, seed)),
          ),
        );
        records.push({
          id,
          assignmentId: assignment.id,
          baseId,
          split,
          label: 'positive',
          seed,
          transformations: [{ family, operation, strength: Math.floor(next() * 3) + 1 }],
        });
      }
    }
  }
  for (const [leftBaseId, rightBaseId] of assignment.hardNegativePairs) {
    records.push({
      id: `${leftBaseId}--${rightBaseId}`,
      assignmentId: assignment.id,
      split,
      label: 'hard-negative',
      leftBaseId,
      rightBaseId,
      transformations: [],
    });
  }
}
const serialized = `${JSON.stringify(records, null, 2)}\n`;
await writeFile(join(output, 'cases.json'), serialized);
await writeFile(
  join(output, 'provenance.json'),
  `${JSON.stringify(
    {
      datasetVersion: manifest.datasetVersion,
      manifestSha256: createHash('sha256').update(JSON.stringify(manifest)).digest('hex'),
      generatedAt: new Date(0).toISOString(),
      cases: records.length,
    },
    null,
    2,
  )}\n`,
);
console.log(`Generated ${records.length} deterministic benchmark cases.`);
