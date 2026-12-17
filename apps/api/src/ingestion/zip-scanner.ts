import { createHash } from 'node:crypto';
import { basename } from 'node:path';

import type { ProgrammingLanguage } from '@anticlone/database';
import chardet from 'chardet';
import ignore from 'ignore';
import yauzl, { type Entry, type ZipFile } from 'yauzl';

export const INGESTION_RULES_VERSION = '2026-12-17.1';

export interface IngestionLimits {
  maxFiles: number;
  maxUncompressedBytes: number;
  maxSourceFileBytes: number;
  maxDepth: number;
  maxCompressionRatio: number;
}

export interface PreviewFile {
  archivePath: string;
  submissionKey: string | null;
  studentName: string | null;
  relativePath: string | null;
  sizeBytes: number;
  checksum: string | null;
  encoding: string | null;
  included: boolean;
  reasonCode: string | null;
  starterTemplate: boolean;
}

export interface IngestionPreview {
  rulesVersion: string;
  structureMode: 'DIRECT' | 'SINGLE_WRAPPER' | 'GROUPED';
  warnings: string[];
  files: PreviewFile[];
  submissions: {
    key: string;
    studentName: string;
    acceptedFiles: number;
    excludedFiles: number;
    sourceBytes: number;
  }[];
  totals: { acceptedFiles: number; excludedFiles: number; sourceBytes: number };
}

export class IngestionArchiveError extends Error {
  constructor(
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

const extensions: Record<ProgrammingLanguage, ReadonlySet<string>> = {
  JAVASCRIPT: new Set(['.js', '.jsx', '.mjs', '.cjs']),
  TYPESCRIPT: new Set(['.ts', '.tsx', '.mts', '.cts']),
  PYTHON: new Set(['.py']),
  JAVA: new Set(['.java']),
  GO: new Set(['.go']),
};

const dependencyAndBuildPatterns = [
  '**/node_modules/**',
  '**/.gradle/**',
  '**/dist/**',
  '**/build/**',
  '**/target/**',
  '**/out/**',
];
const dependencyAndBuildMatcher = ignore().add(dependencyAndBuildPatterns);
const systemPatterns = [
  ...dependencyAndBuildPatterns,
  '**/.git/**',
  '**/.hg/**',
  '**/.svn/**',
  '**/.idea/**',
  '**/.vscode/**',
  '**/__MACOSX/**',
  '**/vendor/**',
  '**/.venv/**',
  '**/venv/**',
  '**/bin/**',
  '**/obj/**',
  '**/__pycache__/**',
  '**/.pytest_cache/**',
  '**/.mypy_cache/**',
  '**/coverage/**',
  '**/.DS_Store',
  '**/*.lock',
  '**/package-lock.json',
  '**/pnpm-lock.yaml',
  '**/yarn.lock',
];
const nestedArchiveExtensions = new Set([
  '.zip',
  '.rar',
  '.7z',
  '.tar',
  '.gz',
  '.bz2',
  '.xz',
  '.jar',
  '.war',
]);
const starterNames = new Set(['starter', '_starter', 'template', 'starter-code', 'starter_code']);

function openZip(zipPath: string): Promise<ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      zipPath,
      { lazyEntries: true, autoClose: true, validateEntrySizes: true },
      (error, zip) => {
        if (error !== null) reject(error);
        else resolve(zip);
      },
    );
  });
}

function readEntry(zip: ZipFile, entry: Entry, maximumBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    zip.openReadStream(entry, (error, stream) => {
      if (error !== null) {
        reject(error);
        return;
      }
      const chunks: Buffer[] = [];
      let bytes = 0;
      stream.on('data', (chunk: Buffer) => {
        bytes += chunk.length;
        if (bytes > maximumBytes)
          stream.destroy(new Error('Source file exceeded its declared limit.'));
        else chunks.push(chunk);
      });
      stream.once('error', reject);
      stream.once('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}

function archiveEntries(
  zipPath: string,
  visit: (zip: ZipFile, entry: Entry) => Promise<void>,
): Promise<void> {
  return openZip(zipPath).then(
    (zip) =>
      new Promise<void>((resolve, reject) => {
        let busy = false;
        const fail = (error: unknown) =>
          reject(error instanceof Error ? error : new Error(String(error)));
        zip.once('error', fail);
        zip.once('end', resolve);
        zip.on('entry', (entry: Entry) => {
          busy = true;
          void visit(zip, entry)
            .then(() => {
              busy = false;
              zip.readEntry();
            })
            .catch(fail);
        });
        zip.once('close', () => {
          if (!busy) resolve();
        });
        zip.readEntry();
      }),
  );
}

function unsafePath(path: string, maxDepth: number): string | null {
  if (path.includes('\\')) return 'UNSAFE_PATH_SEPARATOR';
  if (path.startsWith('/') || /^[A-Za-z]:/.test(path)) return 'ABSOLUTE_PATH';
  const parts = path.split('/').filter(Boolean);
  if (parts.some((part) => part === '.' || part === '..')) return 'PATH_TRAVERSAL';
  if (parts.length > maxDepth) return 'PATH_TOO_DEEP';
  return null;
}

function extension(path: string): string {
  const name = basename(path).toLowerCase();
  const dot = name.lastIndexOf('.');
  return dot < 0 ? '' : name.slice(dot);
}

function decodeSource(body: Buffer): { text: string; encoding: string } | null {
  if (body.includes(0) && !(body[0] === 0xff || body[0] === 0xfe)) return null;
  const detected = (chardet.detect(body) ?? 'UTF-8').toUpperCase();
  if (detected.includes('UTF-16LE'))
    return { text: body.toString('utf16le'), encoding: 'UTF-16LE' };
  if (detected.includes('UTF-16BE')) {
    const swapped = Buffer.from(body);
    swapped.swap16();
    return { text: swapped.toString('utf16le'), encoding: 'UTF-16BE' };
  }
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(body), encoding: 'UTF-8' };
  } catch {
    if (/ASCII|ISO-8859-1|WINDOWS-1252/.test(detected)) {
      return { text: body.toString('latin1'), encoding: detected };
    }
    return null;
  }
}

function isMinified(path: string, text: string): boolean {
  if (/\.min\.[^.]+$/i.test(path)) return true;
  const lines = text.split(/\r?\n/);
  return text.length > 4_000 && lines.some((line) => line.length > 2_000);
}

function isSymlink(entry: Entry): boolean {
  const unixMode = (entry.externalFileAttributes >>> 16) & 0xffff;
  return (unixMode & 0o170000) === 0o120000;
}

function inferStructure(paths: string[]): {
  mode: IngestionPreview['structureMode'];
  wrapper: string | null;
  grouped: boolean;
  warnings: string[];
} {
  const split = paths.map((path) => path.split('/').filter(Boolean));
  const top = new Set(
    split.map((parts) => parts[0]).filter((value): value is string => value !== undefined),
  );
  const wrapper =
    top.size === 1 && split.every((parts) => parts.length >= 3) ? ([...top][0] ?? null) : null;
  const trimmed = split.map((parts) => (wrapper === null ? parts : parts.slice(1)));
  const groups = new Map<string, Set<string>>();
  for (const parts of trimmed) {
    if (parts[0] === undefined || parts[1] === undefined) continue;
    const children = groups.get(parts[0]) ?? new Set<string>();
    children.add(parts[1]);
    groups.set(parts[0], children);
  }
  const groupNamesAreExplicit = [...groups.keys()].every((name) =>
    /^(?:group|class|course|група|группа)[-_ ]?[\p{L}\p{N}]+$/iu.test(name),
  );
  const hasNestedCandidates =
    wrapper === null && groups.size >= 2 && [...groups.values()].every((items) => items.size >= 2);
  const grouped = hasNestedCandidates && groupNamesAreExplicit;
  const warnings: string[] = [];
  if (split.some((parts) => parts.length < (wrapper === null ? 2 : 3))) {
    warnings.push('Files outside a student directory were excluded.');
  }
  if (hasNestedCandidates && !grouped) {
    warnings.push(
      'Nested folders could represent groups or project directories; direct student folders were kept.',
    );
  }
  return {
    mode: wrapper === null ? (grouped ? 'GROUPED' : 'DIRECT') : 'SINGLE_WRAPPER',
    wrapper,
    grouped,
    warnings,
  };
}

function assignSubmission(
  archivePath: string,
  structure: ReturnType<typeof inferStructure>,
): Pick<PreviewFile, 'submissionKey' | 'studentName' | 'relativePath' | 'starterTemplate'> {
  const original = archivePath.split('/').filter(Boolean);
  const parts = structure.wrapper === null ? original : original.slice(1);
  const keyParts = structure.grouped ? parts.slice(0, 2) : parts.slice(0, 1);
  const relative = parts.slice(keyParts.length).join('/');
  const submissionKey = keyParts.join('/');
  const studentName = keyParts.at(-1) ?? null;
  return {
    submissionKey: submissionKey === '' || relative === '' ? null : submissionKey,
    studentName: relative === '' ? null : studentName,
    relativePath: relative === '' ? null : relative,
    starterTemplate: keyParts.some((part) => starterNames.has(part.toLowerCase())),
  };
}

export async function scanZip(
  zipPath: string,
  language: ProgrammingLanguage,
  limits: IngestionLimits,
  userPatterns: string[] = [],
): Promise<IngestionPreview> {
  const matcher = ignore().add(systemPatterns).add(userPatterns);
  const candidates: PreviewFile[] = [];
  const seen = new Set<string>();
  let fileCount = 0;
  let totalUncompressed = 0;

  try {
    await archiveEntries(zipPath, async (zip, entry) => {
      const archivePath = entry.fileName.normalize('NFC').replace(/\/$/, '');
      if (archivePath === '') return;
      fileCount += 1;
      totalUncompressed += entry.uncompressedSize;
      if (fileCount > limits.maxFiles)
        throw new IngestionArchiveError('TOO_MANY_FILES', 'Archive contains too many entries.');
      if (totalUncompressed > limits.maxUncompressedBytes) {
        throw new IngestionArchiveError(
          'UNCOMPRESSED_SIZE_LIMIT',
          'Archive expands beyond the configured limit.',
        );
      }
      const pathReason = unsafePath(archivePath, limits.maxDepth);
      if (pathReason !== null)
        throw new IngestionArchiveError(pathReason, `Unsafe archive path: ${entry.fileName}`);
      const identity = archivePath.toLocaleLowerCase('en-US');
      if (seen.has(identity))
        throw new IngestionArchiveError('AMBIGUOUS_PATH', `Duplicate archive path: ${archivePath}`);
      seen.add(identity);
      if (entry.fileName.endsWith('/')) return;
      const ignoredBuildFile = dependencyAndBuildMatcher.ignores(archivePath);
      if (!ignoredBuildFile && (entry.generalPurposeBitFlag & 0x1) !== 0)
        throw new IngestionArchiveError(
          'ENCRYPTED_ENTRY',
          `Encrypted entries are not allowed: ${archivePath}`,
        );
      if (!ignoredBuildFile && isSymlink(entry))
        throw new IngestionArchiveError(
          'SYMLINK',
          `Symbolic links are not allowed: ${archivePath}`,
        );
      const ratio =
        entry.compressedSize === 0
          ? entry.uncompressedSize === 0
            ? 1
            : Infinity
          : entry.uncompressedSize / entry.compressedSize;
      if (!ignoredBuildFile && ratio > limits.maxCompressionRatio) {
        throw new IngestionArchiveError(
          'COMPRESSION_RATIO_LIMIT',
          `Suspicious compression ratio: ${archivePath}`,
        );
      }

      let reasonCode: string | null = null;
      let checksum: string | null = null;
      let encoding: string | null = null;
      const ext = extension(archivePath);
      if (ignoredBuildFile || matcher.ignores(archivePath)) reasonCode = 'IGNORED_PATH';
      else if (nestedArchiveExtensions.has(ext)) reasonCode = 'NESTED_ARCHIVE';
      else if (!extensions[language].has(ext)) reasonCode = 'LANGUAGE_MISMATCH';
      else if (entry.uncompressedSize > limits.maxSourceFileBytes)
        reasonCode = 'SOURCE_FILE_TOO_LARGE';
      else {
        const body = await readEntry(zip, entry, limits.maxSourceFileBytes);
        const decoded = decodeSource(body);
        if (decoded === null) reasonCode = 'BINARY_OR_UNSUPPORTED_ENCODING';
        else if (isMinified(archivePath, decoded.text)) reasonCode = 'GENERATED_OR_MINIFIED';
        else {
          checksum = createHash('sha256').update(body).digest('hex');
          encoding = decoded.encoding;
        }
      }
      candidates.push({
        archivePath,
        submissionKey: null,
        studentName: null,
        relativePath: null,
        sizeBytes: entry.uncompressedSize,
        checksum,
        encoding,
        included: reasonCode === null,
        reasonCode,
        starterTemplate: false,
      });
    });
  } catch (error) {
    if (error instanceof IngestionArchiveError) throw error;
    throw new IngestionArchiveError(
      'CORRUPT_ARCHIVE',
      error instanceof Error ? error.message : 'The ZIP archive is corrupt.',
    );
  }

  const structure = inferStructure(candidates.map((file) => file.archivePath));
  for (const file of candidates) {
    Object.assign(file, assignSubmission(file.archivePath, structure));
    if (file.submissionKey === null && file.reasonCode === null) {
      file.included = false;
      file.reasonCode = 'OUTSIDE_SUBMISSION';
    }
  }
  candidates.sort((left, right) => left.archivePath.localeCompare(right.archivePath));
  const summary = new Map<string, IngestionPreview['submissions'][number]>();
  for (const file of candidates) {
    if (file.submissionKey === null || file.starterTemplate) continue;
    const current = summary.get(file.submissionKey) ?? {
      key: file.submissionKey,
      studentName: file.studentName ?? file.submissionKey,
      acceptedFiles: 0,
      excludedFiles: 0,
      sourceBytes: 0,
    };
    if (file.included) {
      current.acceptedFiles += 1;
      current.sourceBytes += file.sizeBytes;
    } else current.excludedFiles += 1;
    summary.set(file.submissionKey, current);
  }
  const accepted = candidates.filter((file) => file.included);
  return {
    rulesVersion: INGESTION_RULES_VERSION,
    structureMode: structure.mode,
    warnings: structure.warnings,
    files: candidates,
    submissions: [...summary.values()].sort((left, right) => left.key.localeCompare(right.key)),
    totals: {
      acceptedFiles: accepted.length,
      excludedFiles: candidates.length - accepted.length,
      sourceBytes: accepted.reduce((total, file) => total + file.sizeBytes, 0),
    },
  };
}

export async function readSelectedFiles(
  zipPath: string,
  archivePaths: Set<string>,
): Promise<Map<string, Buffer>> {
  const files = new Map<string, Buffer>();
  await archiveEntries(zipPath, async (zip, entry) => {
    const archivePath = entry.fileName.normalize('NFC').replace(/\/$/, '');
    if (archivePaths.has(archivePath))
      files.set(archivePath, await readEntry(zip, entry, entry.uncompressedSize));
  });
  return files;
}
