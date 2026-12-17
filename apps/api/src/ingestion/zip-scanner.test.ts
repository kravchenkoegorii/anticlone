import { readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough } from 'node:stream';

import { ProgrammingLanguage } from '@anticlone/database';
import { afterEach, describe, expect, it } from 'vitest';
import yazl from 'yazl';

import { IngestionArchiveError, type IngestionLimits, scanZip } from './zip-scanner.js';

const created: string[] = [];
const limits: IngestionLimits = {
  maxFiles: 100,
  maxUncompressedBytes: 2_000_000,
  maxSourceFileBytes: 200_000,
  maxDepth: 10,
  maxCompressionRatio: 100,
};

async function fixture(entries: [string, Buffer | string][]): Promise<string> {
  const zip = new yazl.ZipFile();
  for (const [path, body] of entries)
    zip.addBuffer(Buffer.isBuffer(body) ? body : Buffer.from(body), path);
  const chunks: Buffer[] = [];
  const sink = new PassThrough();
  sink.on('data', (chunk: Buffer) => chunks.push(chunk));
  const completed = new Promise<void>((resolve, reject) => {
    sink.once('end', resolve);
    sink.once('error', reject);
  });
  zip.outputStream.pipe(sink);
  zip.end();
  await completed;
  const path = join(tmpdir(), `ingestion-${crypto.randomUUID()}.zip`);
  await writeFile(path, Buffer.concat(chunks));
  created.push(path);
  return path;
}

afterEach(async () => {
  await Promise.all(created.splice(0).map((path) => rm(path, { force: true })));
});

describe('scanZip', () => {
  it('builds the same manifest and explains every excluded file', async () => {
    const zip = await fixture([
      ['class/student-001/src/index.ts', 'export const answer = 42;\n'],
      ['class/student-001/src/helper.ts', 'export const twice = (n: number) => n * 2;\n'],
      ['class/student-001/node_modules/pkg/index.ts', 'generated'],
      ['class/student-002/main.ts', 'console.log("hello");\n'],
      ['class/student-002/main.py', 'print("wrong language")\n'],
      ['class/student-002/archive.zip', 'nested'],
      ['class/student-002/binary.ts', Buffer.from([0, 1, 2, 3])],
    ]);

    const first = await scanZip(zip, ProgrammingLanguage.TYPESCRIPT, limits);
    const second = await scanZip(zip, ProgrammingLanguage.TYPESCRIPT, limits);

    expect(first).toEqual(second);
    expect(first.structureMode).toBe('SINGLE_WRAPPER');
    expect(first.submissions.map((submission) => submission.key)).toEqual([
      'student-001',
      'student-002',
    ]);
    expect(first.totals.acceptedFiles).toBe(3);
    expect(first.files.find((file) => file.archivePath.endsWith('main.py'))?.reasonCode).toBe(
      'LANGUAGE_MISMATCH',
    );
    expect(first.files.find((file) => file.archivePath.endsWith('archive.zip'))?.reasonCode).toBe(
      'NESTED_ARCHIVE',
    );
    expect(first.files.find((file) => file.archivePath.includes('node_modules'))?.reasonCode).toBe(
      'IGNORED_PATH',
    );
    expect(first.files.find((file) => file.archivePath.endsWith('binary.ts'))?.reasonCode).toBe(
      'BINARY_OR_UNSUPPORTED_ENCODING',
    );
  });

  it('rejects case-insensitive duplicate paths', async () => {
    const zip = await fixture([
      ['student/Foo.ts', 'const a = 1;'],
      ['student/foo.ts', 'const b = 2;'],
    ]);
    await expect(scanZip(zip, ProgrammingLanguage.TYPESCRIPT, limits)).rejects.toMatchObject({
      code: 'AMBIGUOUS_PATH',
    });
  });

  it('skips highly compressed generated files without relaxing the archive size limit', async () => {
    const zip = await fixture([
      ['alice/src/Main.java', 'class Main {}\n'],
      ['alice/target/generated/Generated.java', ' '.repeat(100_000)],
      ['bob/src/Main.java', 'class Main {}\n'],
      ['bob/.gradle/cache.java', ' '.repeat(100_000)],
    ]);

    const preview = await scanZip(zip, ProgrammingLanguage.JAVA, limits);
    expect(preview.totals.acceptedFiles).toBe(2);
    expect(preview.files.filter((file) => file.reasonCode === 'IGNORED_PATH')).toHaveLength(2);
    await expect(
      scanZip(zip, ProgrammingLanguage.JAVA, { ...limits, maxUncompressedBytes: 150_000 }),
    ).rejects.toMatchObject({ code: 'UNCOMPRESSED_SIZE_LIMIT' });

    const sourceZip = await fixture([['alice/src/Main.java', ' '.repeat(100_000)]]);
    await expect(scanZip(sourceZip, ProgrammingLanguage.JAVA, limits)).rejects.toMatchObject({
      code: 'COMPRESSION_RATIO_LIMIT',
    });
  });

  it('supports explicit groups without confusing project directories for students', async () => {
    const grouped = await fixture([
      ['group-a/alice/main.ts', 'export const a = 1;'],
      ['group-a/bob/main.ts', 'export const b = 1;'],
      ['group-b/cora/main.ts', 'export const c = 1;'],
      ['group-b/dan/main.ts', 'export const d = 1;'],
    ]);
    const groupedPreview = await scanZip(grouped, ProgrammingLanguage.TYPESCRIPT, limits);
    expect(groupedPreview.structureMode).toBe('GROUPED');
    expect(groupedPreview.submissions.map((submission) => submission.key)).toEqual([
      'group-a/alice',
      'group-a/bob',
      'group-b/cora',
      'group-b/dan',
    ]);

    const projects = await fixture([
      ['alice/src/main.ts', 'export const a = 1;'],
      ['alice/test/main.ts', 'export const a = 1;'],
      ['bob/src/main.ts', 'export const b = 1;'],
      ['bob/test/main.ts', 'export const b = 1;'],
    ]);
    const projectPreview = await scanZip(projects, ProgrammingLanguage.TYPESCRIPT, limits);
    expect(projectPreview.structureMode).toBe('DIRECT');
    expect(projectPreview.submissions.map((submission) => submission.key)).toEqual([
      'alice',
      'bob',
    ]);
    expect(projectPreview.warnings).toHaveLength(1);
  });

  it('rejects a high-ratio ZIP bomb before reading its contents', async () => {
    const zip = await fixture([['student/bomb.ts', 'x'.repeat(100_000)]]);
    await expect(scanZip(zip, ProgrammingLanguage.TYPESCRIPT, limits)).rejects.toMatchObject({
      code: 'COMPRESSION_RATIO_LIMIT',
    });
  });

  it('rejects traversal paths even when forged into a valid ZIP directory', async () => {
    const zip = await fixture([['aa/evil.ts', 'throw new Error();']]);
    const bytes = await readFile(zip);
    const safe = Buffer.from('aa/evil.ts');
    const unsafe = Buffer.from('../evil.ts');
    let offset = 0;
    while ((offset = bytes.indexOf(safe, offset)) >= 0) {
      unsafe.copy(bytes, offset);
      offset += unsafe.length;
    }
    await writeFile(zip, bytes);
    await expect(scanZip(zip, ProgrammingLanguage.TYPESCRIPT, limits)).rejects.toBeInstanceOf(
      IngestionArchiveError,
    );
  });

  it('enforces the entry count and depth limits', async () => {
    const tooMany = await fixture([
      ['a/one.ts', '1'],
      ['b/two.ts', '2'],
    ]);
    await expect(
      scanZip(tooMany, ProgrammingLanguage.TYPESCRIPT, { ...limits, maxFiles: 1 }),
    ).rejects.toMatchObject({
      code: 'TOO_MANY_FILES',
    });

    const tooDeep = await fixture([['a/b/c/d/e.ts', '1']]);
    await expect(
      scanZip(tooDeep, ProgrammingLanguage.TYPESCRIPT, { ...limits, maxDepth: 3 }),
    ).rejects.toMatchObject({
      code: 'PATH_TOO_DEEP',
    });
  });
});
