import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const corpus = join(root, 'corpus-v1');
const output = join(root, 'generated', 'performance');
const manifest = JSON.parse(await readFile(join(corpus, 'manifest.json'), 'utf8'));
const sizes = [10, 40, 100];

async function readBase(baseId) {
  const assignment = manifest.assignments.find((entry) => entry.bases.includes(baseId));
  if (assignment === undefined) throw new Error(`No assignment found for ${baseId}.`);
  const directory = join(corpus, 'base', baseId);
  const [name] = await readdir(directory);
  if (name === undefined) throw new Error(`Base ${baseId} has no source file.`);
  return {
    assignment,
    name,
    source: await readFile(join(directory, name), 'utf8'),
  };
}

function variant(source, index, language) {
  const marker = `synthetic-workload-${String(index).padStart(3, '0')}`;
  return `${source}\n${language === 'PYTHON' ? '#' : '//'} ${marker}\n`;
}

await rm(output, { recursive: true, force: true });
for (const size of sizes) {
  const directory = join(output, `${size}-students`);
  await mkdir(directory, { recursive: true });
  const submissions = [];
  for (let index = 0; index < size; index += 1) {
    const baseId = manifest.assignments.flatMap((assignment) => assignment.bases)[index % 8];
    const base = await readBase(baseId);
    const studentId = `student-${String(index + 1).padStart(3, '0')}`;
    await mkdir(join(directory, studentId), { recursive: true });
    await writeFile(
      join(directory, studentId, base.name),
      variant(base.source, index + 1, base.assignment.language),
    );
    submissions.push({ studentId, baseId, language: base.assignment.language });
  }
  const metadata = {
    dataset: `${size}-students`,
    students: size,
    sourceSha256: createHash('sha256').update(JSON.stringify(submissions)).digest('hex'),
    submissions,
  };
  await writeFile(join(directory, 'manifest.json'), `${JSON.stringify(metadata, null, 2)}\n`);
}
console.log(`Generated performance datasets for ${sizes.join(', ')} students.`);
