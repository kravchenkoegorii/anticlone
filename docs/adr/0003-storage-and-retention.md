# ADR 0003: Storage and retention

- Status: accepted
- Date: 2026-09-16

## Decision

Use PostgreSQL for metadata and results, Redis for BullMQ and transient events,
and S3-compatible object storage for archives, normalized bundles, reports, and
large artifacts. Raw ZIP files are retained for seven days by default, with a
per-assignment override.

Every generated result records dataset/run identifiers, parser and algorithm
versions, parameters, and source artifact checksums.

## Consequences

- Cleanup is an explicit idempotent background workflow.
- Database rows reference object keys, never local filesystem paths.
- Exports can reproduce the configuration and provenance shown in the UI.
