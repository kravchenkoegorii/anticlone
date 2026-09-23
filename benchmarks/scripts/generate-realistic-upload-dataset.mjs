import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const artifacts = join(root, 'artifacts');
const archive = join(artifacts, 'antiplagiarism-realistic-typescript-10-students.zip');
const notes = join(artifacts, 'antiplagiarism-realistic-typescript-10-students-notes.md');

function lines(count, makeLine) {
  return Array.from({ length: count }, (_, index) => makeLine(index + 1)).join('\n');
}

function catalogRows(prefix) {
  return lines(
    320,
    (index) =>
      `  { id: '${prefix}-${String(index).padStart(3, '0')}', title: 'Knowledge item ${index}', body: 'Reference material ${index} covers topic ${index % 9}.', tags: ['topic-${index % 9}', 'level-${index % 4}'] },`,
  );
}

function baselineFiles(seed = 'baseline') {
  const tokenRules = lines(
    80,
    (index) =>
      `export const TOKEN_RULE_${String(index).padStart(2, '0')} = /${String.fromCharCode(96 + ((index % 20) + 1))}[a-z0-9_-]*/gi;`,
  );
  const scoringHelpers = lines(
    60,
    (index) =>
      `export function weight${index}(value: number): number { return value * ${index + 1}; }`,
  );
  const reportColumns = lines(80, (index) => `  'metric_${String(index).padStart(2, '0')}',`);
  return {
    'src/domain/types.ts': `export interface Document {\n  id: string;\n  title: string;\n  body: string;\n  tags: string[];\n}\n\nexport interface SearchHit {\n  document: Document;\n  score: number;\n  matchedTerms: string[];\n}\n\nexport interface SearchRequest {\n  query: string;\n  limit?: number;\n  requiredTags?: string[];\n}\n`,
    'src/domain/errors.ts': `export class ValidationError extends Error {}\nexport class NotFoundError extends Error {}\nexport class QueryError extends Error {}\n\nexport function invariant(condition: unknown, message: string): asserts condition {\n  if (!condition) throw new ValidationError(message);\n}\n`,
    'src/utils/arrays.ts': `export function unique<T>(values: T[]): T[] { return [...new Set(values)]; }\nexport function chunks<T>(values: T[], size: number): T[][] {\n  const output: T[][] = [];\n  for (let index = 0; index < values.length; index += size) output.push(values.slice(index, index + size));\n  return output;\n}\nexport function frequency(values: string[]): Map<string, number> {\n  return values.reduce((map, value) => map.set(value, (map.get(value) ?? 0) + 1), new Map<string, number>());\n}\n`,
    'src/utils/text.ts': `export function normalizeText(value: string): string {\n  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();\n}\nexport function tokenize(value: string): string[] {\n  return normalizeText(value).split(' ').filter((token) => token.length > 1);\n}\nexport function overlap(left: string[], right: string[]): string[] {\n  const candidates = new Set(right);\n  return left.filter((token) => candidates.has(token));\n}\n`,
    'src/repository/memory-document-repository.ts': `import type { Document } from '../domain/types.js';\n\nexport class MemoryDocumentRepository {\n  private readonly documents = new Map<string, Document>();\n  constructor(seed: Document[]) { seed.forEach((document) => this.documents.set(document.id, document)); }\n  list(): Document[] { return [...this.documents.values()]; }\n  byId(id: string): Document | undefined { return this.documents.get(id); }\n  upsert(document: Document): void { this.documents.set(document.id, document); }\n}\n`,
    'src/services/tokenize.ts': `import { tokenize } from '../utils/text.js';\n\n${tokenRules}\n\nexport function queryTokens(query: string): string[] {\n  return tokenize(query).filter((token) => token.length > 2);\n}\n\nexport function tokenCounts(query: string): Map<string, number> {\n  return queryTokens(query).reduce((map, token) => map.set(token, (map.get(token) ?? 0) + 1), new Map<string, number>());\n}\n`,
    'src/services/rank.ts': `import type { Document, SearchHit } from '../domain/types.js';\nimport { overlap, tokenize } from '../utils/text.js';\n\n${scoringHelpers}\n\nexport function rankDocuments(documents: Document[], query: string): SearchHit[] {\n  const queryTerms = tokenize(query);\n  return documents\n    .map((document) => {\n      const matchedTerms = overlap(queryTerms, tokenize(document.title + ' ' + document.body));\n      const score = matchedTerms.length / Math.max(queryTerms.length, 1);\n      return { document, score, matchedTerms };\n    })\n    .filter((hit) => hit.score > 0)\n    .sort((left, right) => right.score - left.score || left.document.title.localeCompare(right.document.title));\n}\n`,
    'src/services/search.ts': `import type { SearchHit, SearchRequest } from '../domain/types.js';\nimport { MemoryDocumentRepository } from '../repository/memory-document-repository.js';\nimport { rankDocuments } from './rank.js';\n\nexport class SearchService {\n  constructor(private readonly repository: MemoryDocumentRepository) {}\n\n  search(request: SearchRequest): SearchHit[] {\n    const allowed = request.requiredTags ?? [];\n    const candidates = this.repository.list().filter((document) =>\n      allowed.length === 0 || allowed.every((tag) => document.tags.includes(tag)),\n    );\n    return rankDocuments(candidates, request.query).slice(0, request.limit ?? 20);\n  }\n}\n`,
    'src/services/analytics.ts': `import type { SearchHit } from '../domain/types.js';\n\nexport interface SearchSummary { total: number; averageScore: number; terms: string[]; }\n\nexport function summarize(hits: SearchHit[]): SearchSummary {\n  const total = hits.length;\n  const averageScore = total === 0 ? 0 : hits.reduce((sum, hit) => sum + hit.score, 0) / total;\n  const terms = [...new Set(hits.flatMap((hit) => hit.matchedTerms))].sort();\n  return { total, averageScore, terms };\n}\n`,
    'src/services/validation.ts': `import type { SearchRequest } from '../domain/types.js';\nimport { ValidationError } from '../domain/errors.js';\n\nexport function validateRequest(request: SearchRequest): void {\n  if (request.query.trim().length < 2) throw new ValidationError('Query must contain at least two characters.');\n  if (request.limit !== undefined && (request.limit < 1 || request.limit > 100)) {\n    throw new ValidationError('Limit must be between 1 and 100.');\n  }\n}\n`,
    'src/fixtures/catalog.ts': `import type { Document } from '../domain/types.js';\n\nexport const catalog: Document[] = [\n${catalogRows(seed)}\n];\n`,
    'src/api/controller.ts': `import type { SearchRequest } from '../domain/types.js';\nimport { summarize } from '../services/analytics.js';\nimport { SearchService } from '../services/search.js';\nimport { validateRequest } from '../services/validation.js';\n\nexport function createController(service: SearchService) {\n  return {\n    search(request: SearchRequest) {\n      validateRequest(request);\n      const hits = service.search(request);\n      return { hits, summary: summarize(hits) };\n    },\n  };\n}\n`,
    'src/api/routes.ts': `export const routes = [\n  { method: 'GET', path: '/health' },\n  { method: 'POST', path: '/search' },\n  { method: 'GET', path: '/documents/:id' },\n] as const;\n`,
    'src/report/columns.ts': `export const reportColumns = [\n${reportColumns}\n] as const;\n`,
    'src/app.ts': `import { createController } from './api/controller.js';\nimport { catalog } from './fixtures/catalog.js';\nimport { MemoryDocumentRepository } from './repository/memory-document-repository.js';\nimport { SearchService } from './services/search.js';\n\nexport function createApplication() {\n  const repository = new MemoryDocumentRepository(catalog);\n  return createController(new SearchService(repository));\n}\n`,
    'src/index.ts': `import { createApplication } from './app.js';\n\nconst app = createApplication();\nexport const exampleResponse = app.search({ query: 'reference topic', limit: 10 });\n`,
  };
}

function independentFiles(seed) {
  const entries = lines(
    320,
    (index) =>
      `  { key: '${seed}-${index}', headline: 'Article ${index}', text: 'Independent corpus phrase ${index * 7}.', labels: ['category-${index % 6}'] },`,
  );
  const metrics = lines(80, (index) => `export const BUCKET_${index} = '${seed}-bucket-${index}';`);
  return {
    'src/model/article.ts': `export type Article = { key: string; headline: string; text: string; labels: string[] };\nexport type Match = { item: Article; confidence: number; reasons: string[] };\n`,
    'src/model/request.ts': `export type LookupRequest = { phrase: string; maximum?: number; labels?: string[] };\n`,
    'src/lib/words.ts': `export const words = (input: string): string[] => input.toLocaleLowerCase().match(/[a-z0-9]+/g) ?? [];\nexport const common = (a: string[], b: string[]): string[] => a.filter((word) => new Set(b).has(word));\n`,
    'src/lib/numbers.ts': `export const average = (values: number[]): number => values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;\nexport const bounded = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));\n`,
    'src/store/article-store.ts': `import type { Article } from '../model/article.js';\nexport class ArticleStore { constructor(private readonly data: Article[]) {} all(): Article[] { return this.data; } }\n`,
    'src/logic/filter.ts': `import type { Article, LookupRequest } from '../model/article.js';\nexport function filterArticles(items: Article[], request: LookupRequest): Article[] {\n  return items.filter((item) => (request.labels ?? []).every((label) => item.labels.includes(label)));\n}\n`,
    'src/logic/score.ts': `import type { Article, Match } from '../model/article.js';\nimport { common, words } from '../lib/words.js';\nexport function score(item: Article, phrase: string): Match {\n  const reasons = common(words(item.headline + ' ' + item.text), words(phrase));\n  return { item, reasons, confidence: reasons.length / Math.max(words(phrase).length, 1) };\n}\n`,
    'src/logic/lookup.ts': `import type { LookupRequest, Match } from '../model/request.js';\nimport { ArticleStore } from '../store/article-store.js';\nimport { filterArticles } from './filter.js';\nimport { score } from './score.js';\nexport function lookup(store: ArticleStore, request: LookupRequest): Match[] {\n  return filterArticles(store.all(), request).map((item) => score(item, request.phrase)).filter((match) => match.confidence > 0).sort((a, b) => b.confidence - a.confidence).slice(0, request.maximum ?? 12);\n}\n`,
    'src/data/articles.ts': `import type { Article } from '../model/article.js';\nexport const articles: Article[] = [\n${entries}\n];\n`,
    'src/data/metrics.ts': `${metrics}\n`,
    'src/http/handler.ts': `import type { LookupRequest } from '../model/request.js';\nimport { articles } from '../data/articles.js';\nimport { ArticleStore } from '../store/article-store.js';\nimport { lookup } from '../logic/lookup.js';\nexport function handle(request: LookupRequest) { return lookup(new ArticleStore(articles), request); }\n`,
    'src/http/routes.ts': `export const endpoints = ['GET /status', 'POST /lookup', 'GET /articles'] as const;\n`,
    'src/diagnostics/audit.ts': `export type Audit = { action: string; at: string };\nexport const audit = (action: string): Audit => ({ action, at: new Date().toISOString() });\n`,
    'src/main.ts': `import { handle } from './http/handler.js';\nexport const sample = handle({ phrase: 'independent corpus', maximum: 6 });\n`,
  };
}

function replaceWords(source, entries) {
  return entries.reduce(
    (next, [from, to]) => next.replace(new RegExp(`\\b${from}\\b`, 'g'), to),
    source,
  );
}

function formatVariation(source) {
  return source
    .replaceAll('  ', '    ')
    .replaceAll(';\n', ';\n\n')
    .replaceAll("'", '"')
    .replaceAll(' => ', '  =>  ');
}

function projectVariant(mode, seed) {
  const files = baselineFiles('baseline');
  if (mode === 'format')
    return Object.fromEntries(
      Object.entries(files).map(([path, body]) => [path, formatVariation(body)]),
    );
  if (mode === 'consistent-rename') {
    const mapping = [
      ['Document', 'RecordItem'],
      ['SearchHit', 'RankedItem'],
      ['query', 'phrase'],
      ['document', 'entry'],
      ['repository', 'storage'],
      ['search', 'lookup'],
      ['catalog', 'library'],
    ];
    return Object.fromEntries(
      Object.entries(files).map(([path, body]) => [path, replaceWords(body, mapping)]),
    );
  }
  if (mode === 'blind-rename') {
    const mapping = [
      ['index', 'cursor'],
      ['value', 'item'],
      ['values', 'items'],
      ['sum', 'total'],
      ['map', 'table'],
      ['left', 'first'],
      ['right', 'second'],
    ];
    return Object.fromEntries(
      Object.entries(files).map(([path, body]) => [path, replaceWords(body, mapping)]),
    );
  }
  if (mode === 'literal-and-comments') {
    return Object.fromEntries(
      Object.entries(files).map(([path, body]) => [
        path,
        body.replaceAll('topic', 'subject').replaceAll('Reference material', 'Imported note') +
          `\n// student note: ${seed}\n`,
      ]),
    );
  }
  if (mode === 'dead-code') {
    return Object.fromEntries(
      Object.entries(files).map(([path, body]) => [
        path,
        `${body}\nexport function unused${seed.replaceAll('-', '')}(input: string): string { return input.split('').reverse().join(''); }\n`,
      ]),
    );
  }
  return files;
}

function partialProject(seed, copiedPaths) {
  const copied = baselineFiles('baseline');
  const independent = independentFiles(seed);
  const selected = Object.fromEntries(copiedPaths.map((path) => [path, copied[path]]));
  return { ...independent, ...selected };
}

async function writeProject(rootDir, student, files) {
  for (const [path, content] of Object.entries(files)) {
    const destination = join(rootDir, student, path);
    await mkdir(dirname(destination), { recursive: true });
    await writeFile(destination, content);
  }
}

function zip(directory) {
  return new Promise((resolve, reject) => {
    const process = spawn(
      'zip',
      ['-q', '-r', archive, ...projectDefinitions.map((item) => item.student)],
      { cwd: directory },
    );
    process.once('error', reject);
    process.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`zip exited with ${String(code)}`)),
    );
  });
}

const projectDefinitions = [
  {
    student: 'student-01-original',
    scenario: 'reference implementation',
    files: projectVariant('original', 'one'),
  },
  {
    student: 'student-02-format-copy',
    scenario: 'formatting and quote changes',
    files: projectVariant('format', 'two'),
  },
  {
    student: 'student-03-consistent-rename',
    scenario: 'systematic semantic renaming',
    files: projectVariant('consistent-rename', 'three'),
  },
  {
    student: 'student-04-blind-rename',
    scenario: 'generic local-variable renaming',
    files: projectVariant('blind-rename', 'four'),
  },
  {
    student: 'student-05-literal-comment-change',
    scenario: 'changed literals and comments',
    files: projectVariant('literal-and-comments', 'five'),
  },
  {
    student: 'student-06-dead-code-wrapper',
    scenario: 'copied project with dead code',
    files: projectVariant('dead-code', 'six'),
  },
  {
    student: 'student-07-partial-core-copy',
    scenario: 'copied search core plus independent shell',
    files: partialProject('seven', [
      'src/services/search.ts',
      'src/services/rank.ts',
      'src/utils/text.ts',
      'src/domain/types.ts',
    ]),
  },
  {
    student: 'student-08-independent',
    scenario: 'independent implementation',
    files: independentFiles('eight'),
  },
  {
    student: 'student-09-independent-alt',
    scenario: 'second independent implementation',
    files: independentFiles('nine'),
  },
  {
    student: 'student-10-mixed-copy',
    scenario: 'copied repository and tokenizer plus independent implementation',
    files: partialProject('ten', [
      'src/repository/memory-document-repository.ts',
      'src/services/tokenize.ts',
      'src/utils/arrays.ts',
    ]),
  },
];

await mkdir(artifacts, { recursive: true });
await rm(archive, { force: true });
const workdir = await mkdtemp(join(tmpdir(), 'antiplagiarism-realistic-dataset-'));
try {
  await Promise.all(
    projectDefinitions.map((project) => writeProject(workdir, project.student, project.files)),
  );
  await zip(workdir);
  const fileCount = projectDefinitions.reduce(
    (total, project) => total + Object.keys(project.files).length,
    0,
  );
  await writeFile(
    notes,
    `# Realistic TypeScript plagiarism dataset\n\n- Students: ${projectDefinitions.length}\n- Source files: ${fileCount}\n- Archive: \`${archive.split('/').pop()}\`\n\n## Intended scenarios\n\n${projectDefinitions.map((project) => `- **${project.student}** — ${project.scenario}`).join('\n')}\n`,
  );
  console.log(
    `Created ${archive} with ${String(projectDefinitions.length)} students and ${String(fileCount)} TypeScript files.`,
  );
} finally {
  await rm(workdir, { recursive: true, force: true });
}
