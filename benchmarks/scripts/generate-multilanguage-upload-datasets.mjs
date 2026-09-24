import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const artifacts = join(root, 'artifacts');

const scenarios = [
  { student: 'student-01-reference', mode: 'reference', description: 'reference implementation' },
  { student: 'student-02-exact-copy', mode: 'exact-copy', description: 'exact copy' },
  {
    student: 'student-03-format-only',
    mode: 'format-only',
    description: 'formatting and comment changes',
  },
  { student: 'student-04-rename', mode: 'rename', description: 'systematic identifier renaming' },
  {
    student: 'student-05-literal-change',
    mode: 'literal-change',
    description: 'changed literals and messages',
  },
  {
    student: 'student-06-dead-code',
    mode: 'dead-code',
    description: 'copied solution with dead helpers',
  },
  {
    student: 'student-07-partial-copy',
    mode: 'partial-copy',
    description: 'copied core with an independent wrapper',
  },
  {
    student: 'student-08-independent',
    mode: 'independent',
    description: 'independent implementation',
  },
  {
    student: 'student-09-independent-alt',
    mode: 'independent-alt',
    description: 'second independent implementation',
  },
  {
    student: 'student-10-mixed-copy',
    mode: 'mixed-copy',
    description: 'copied utility plus independent solution',
  },
];

function rows(language, seed) {
  const items = Array.from({ length: 260 }, (_, index) => index + 1);
  if (language === 'python') {
    return items
      .map(
        (index) =>
          `    {"id": "${seed}-${String(index).padStart(3, '0')}", "title": "Knowledge item ${index}", "body": "Reference material ${index} covers topic ${index % 9}"},`,
      )
      .join('\n');
  }
  if (language === 'java') {
    return items
      .map(
        (index) =>
          `        new Document("${seed}-${String(index).padStart(3, '0')}", "Knowledge item ${index}", "Reference material ${index} covers topic ${index % 9}"),`,
      )
      .join('\n');
  }
  return items
    .map(
      (index) =>
        `\t{ID: "${seed}-${String(index).padStart(3, '0')}", Title: "Knowledge item ${index}", Body: "Reference material ${index} covers topic ${index % 9}"},`,
    )
    .join('\n');
}

function reference(language, seed = 'baseline') {
  const catalog = rows(language, seed);
  if (language === 'python') {
    return {
      'src/model.py': `from dataclasses import dataclass\n\n@dataclass(frozen=True)\nclass SearchHit:\n    identifier: str\n    title: str\n    score: float\n    matched_terms: list[str]\n`,
      'src/text.py': `def normalize_text(value: str) -> list[str]:\n    return [part.lower() for part in value.replace('-', ' ').split() if len(part) > 1]\n\ndef overlap(left: list[str], right: list[str]) -> list[str]:\n    right_set = set(right)\n    return [word for word in left if word in right_set]\n`,
      'src/catalog.py': `CATALOG = [\n${catalog}\n]\n`,
      'src/search.py': `from model import SearchHit\nfrom text import normalize_text, overlap\n\ndef rank_documents(documents: list[dict], query: str) -> list[SearchHit]:\n    query_terms = normalize_text(query)\n    hits = []\n    for document in documents:\n        words = normalize_text(document["title"] + " " + document["body"])\n        matched = overlap(query_terms, words)\n        score = len(matched) / max(len(query_terms), 1)\n        if score > 0:\n            hits.append(SearchHit(document["id"], document["title"], score, matched))\n    return sorted(hits, key=lambda hit: (-hit.score, hit.title))\n`,
      'src/app.py': `from catalog import CATALOG\nfrom search import rank_documents\n\ndef search(query: str, limit: int = 20):\n    return rank_documents(CATALOG, query)[:limit]\n\nEXAMPLE = search("reference topic", 10)\n`,
    };
  }
  if (language === 'java') {
    return {
      'src/Document.java': `package search;\n\npublic record Document(String id, String title, String body) {}\n`,
      'src/TextTools.java': `package search;\n\nimport java.util.Arrays;\nimport java.util.List;\nimport java.util.Locale;\nimport java.util.Set;\n\npublic final class TextTools {\n  private TextTools() {}\n  public static List<String> tokens(String value) {\n    return Arrays.stream(value.toLowerCase(Locale.ROOT).replace('-', ' ').split("\\\\s+"))\n      .filter(token -> token.length() > 1).toList();\n  }\n  public static long overlap(List<String> left, List<String> right) {\n    Set<String> candidates = Set.copyOf(right);\n    return left.stream().filter(candidates::contains).count();\n  }\n}\n`,
      'src/Catalog.java': `package search;\n\nimport java.util.List;\n\npublic final class Catalog {\n  private Catalog() {}\n  public static final List<Document> ITEMS = List.of(\n${catalog}\n  );\n}\n`,
      'src/SearchService.java': `package search;\n\nimport java.util.Comparator;\nimport java.util.List;\n\npublic final class SearchService {\n  public record Hit(Document document, double score) {}\n  public List<Hit> search(List<Document> documents, String query) {\n    List<String> terms = TextTools.tokens(query);\n    return documents.stream()\n      .map(document -> new Hit(document, (double) TextTools.overlap(terms, TextTools.tokens(document.title() + " " + document.body())) / Math.max(terms.size(), 1)))\n      .filter(hit -> hit.score() > 0)\n      .sorted(Comparator.comparing(Hit::score).reversed().thenComparing(hit -> hit.document().title()))\n      .toList();\n  }\n}\n`,
      'src/Application.java': `package search;\n\npublic final class Application {\n  private Application() {}\n  public static Object example() {\n    return new SearchService().search(Catalog.ITEMS, "reference topic");\n  }\n}\n`,
    };
  }
  return {
    'src/model.go': `package search\n\ntype Document struct { ID string; Title string; Body string }\ntype Hit struct { Document Document; Score float64; Terms []string }\n`,
    'src/text.go': `package search\n\nimport "strings"\n\nfunc tokens(value string) []string {\n  words := strings.Fields(strings.ToLower(strings.ReplaceAll(value, "-", " ")))\n  result := make([]string, 0, len(words))\n  for _, word := range words { if len(word) > 1 { result = append(result, word) } }\n  return result\n}\nfunc overlap(left, right []string) []string {\n  candidates := map[string]bool{}; for _, word := range right { candidates[word] = true }\n  result := []string{}; for _, word := range left { if candidates[word] { result = append(result, word) } }\n  return result\n}\n`,
    'src/catalog.go': `package search\n\nvar Catalog = []Document{\n${catalog}\n}\n`,
    'src/search.go': `package search\n\nimport "sort"\n\nfunc RankDocuments(documents []Document, query string) []Hit {\n  terms := tokens(query); hits := []Hit{}\n  for _, document := range documents {\n    matched := overlap(terms, tokens(document.Title + " " + document.Body))\n    score := float64(len(matched)) / float64(max(len(terms), 1))\n    if score > 0 { hits = append(hits, Hit{Document: document, Score: score, Terms: matched}) }\n  }\n  sort.Slice(hits, func(i, j int) bool { return hits[i].Score > hits[j].Score })\n  return hits\n}\nfunc max(left, right int) int { if left > right { return left }; return right }\n`,
    'src/app.go': `package search\n\nfunc Example() []Hit { return RankDocuments(Catalog, "reference topic") }\n`,
  };
}

function independent(language, seed) {
  const base = reference(language, `independent-${seed}`);
  const joined = Object.entries(base).map(([path, body]) => [
    path,
    body
      .replaceAll('Document', 'Article')
      .replaceAll('document', 'article')
      .replaceAll('Search', 'Lookup')
      .replaceAll('search', 'lookup')
      .replaceAll('reference topic', 'independent corpus'),
  ]);
  return Object.fromEntries(joined);
}

function mutate(files, scenario, language) {
  if (scenario === 'independent' || scenario === 'independent-alt')
    return independent(language, scenario);
  const result = Object.fromEntries(Object.entries(files));
  if (scenario === 'format-only') {
    return Object.fromEntries(
      Object.entries(result).map(([path, body]) => [
        path,
        body.replaceAll('\n', '\n\n').replaceAll('  ', '    '),
      ]),
    );
  }
  if (scenario === 'rename') {
    return Object.fromEntries(
      Object.entries(result).map(([path, body]) => [
        path,
        body
          .replaceAll('query', 'phrase')
          .replaceAll('Query', 'Phrase')
          .replaceAll('document', 'entry')
          .replaceAll('Document', 'Entry')
          .replaceAll('terms', 'words'),
      ]),
    );
  }
  if (scenario === 'literal-change') {
    return Object.fromEntries(
      Object.entries(result).map(([path, body]) => [
        path,
        body
          .replaceAll('Reference material', 'Imported note')
          .replaceAll('Knowledge item', 'Study record'),
      ]),
    );
  }
  if (scenario === 'dead-code') {
    const extension = language === 'python' ? 'py' : language === 'java' ? 'java' : 'go';
    result[`src/unused_helpers.${extension}`] =
      language === 'python'
        ? `def reverse_value(value: str) -> str:\n    return value[::-1]\n`
        : language === 'java'
          ? `package search;\npublic final class UnusedHelpers { private UnusedHelpers() {} public static String reverse(String value) { return new StringBuilder(value).reverse().toString(); } }\n`
          : `package search\nfunc reverseValue(value string) string { bytes := []rune(value); for left, right := 0, len(bytes)-1; left < right; left, right = left+1, right-1 { bytes[left], bytes[right] = bytes[right], bytes[left] }; return string(bytes) }\n`;
  }
  if (scenario === 'partial-copy' || scenario === 'mixed-copy') {
    const keep =
      scenario === 'partial-copy' ? ['src/text.', 'src/search.'] : ['src/text.', 'src/model.'];
    const own = independent(language, `${scenario}-own`);
    for (const path of Object.keys(result))
      if (!keep.some((fragment) => path.includes(fragment))) result[path] = own[path];
  }
  return result;
}

async function writeProject(directory, student, files) {
  for (const [path, content] of Object.entries(files)) {
    const location = join(directory, student, path);
    await mkdir(dirname(location), { recursive: true });
    await writeFile(location, content);
  }
}

function archive(directory, name, students) {
  return new Promise((resolve, reject) => {
    const process = spawn('zip', ['-q', '-r', name, ...students], { cwd: directory });
    process.once('error', reject);
    process.once('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`zip exited with ${String(code)}`)),
    );
  });
}

await mkdir(artifacts, { recursive: true });
const languages = ['python', 'java', 'go'];
for (const language of languages) {
  const output = join(artifacts, `antiplagiarism-realistic-${language}-10-students.zip`);
  const workdir = await mkdtemp(join(tmpdir(), `antiplagiarism-${language}-`));
  try {
    const projects = scenarios.map((scenario) => ({
      ...scenario,
      files: mutate(reference(language), scenario.mode, language),
    }));
    await Promise.all(
      projects.map((project) => writeProject(workdir, project.student, project.files)),
    );
    await rm(output, { force: true });
    await archive(
      workdir,
      output,
      projects.map((project) => project.student),
    );
    const sourceFiles = projects.reduce(
      (total, project) => total + Object.keys(project.files).length,
      0,
    );
    await writeFile(
      join(artifacts, `antiplagiarism-realistic-${language}-10-students-notes.md`),
      `# Realistic ${language} plagiarism dataset\n\n- Students: 10\n- Source files: ${String(sourceFiles)}\n- Cases: exact copy, formatting, renaming, literal changes, dead code, partial copy, mixed copy, and independent solutions.\n\n${scenarios.map(({ student, description }) => `- **${student}** — ${description}`).join('\n')}\n`,
    );
    console.log(
      `Created ${output} with 10 ${language} submissions and ${String(sourceFiles)} files.`,
    );
  } finally {
    await rm(workdir, { recursive: true, force: true });
  }
}
