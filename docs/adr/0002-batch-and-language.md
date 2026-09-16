# ADR 0002: Batch and language contract

- Status: accepted
- Date: 2026-09-16

## Decision

One ZIP represents one assignment batch. Each top-level student directory is
one submission; one optional common wrapper directory is accepted. A language
profile is selected once for the assignment and applies to all submissions.

The MVP exposes automatic detection with manual confirmation for JavaScript,
TypeScript, Python, Java, and Go. Cross-language comparison is not performed.
Unsupported languages may later use text-only methods, but the MVP guarantees
all eight methods only for supported profiles.

## Consequences

- Parsers and thresholds are deterministic for a run.
- Mixed-language files are surfaced in ingest preview and excluded by default.
- A language cannot silently change after the first confirmed ingest.
- C, C++, and C# adapters remain outside the current implementation scope.
