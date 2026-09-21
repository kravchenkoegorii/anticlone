# Contracts, state machines, and durable-state ownership

This document fixes the service boundaries for API v1 before product business logic is implemented.

## REST API v1

All public endpoints are rooted at `/v1`. JSON request and response field names use `camelCase`. UUIDs are opaque identifiers. Timestamps use RFC 3339 UTC strings. Collection endpoints use cursor pagination and return `items` plus `nextCursor`.

Planned resources and operations:

- `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, and `/auth/me` manage browser sessions.
- `/courses` and `/courses/{courseId}` manage owned courses and membership.
- `/courses/{courseId}/assignments` and `/assignments/{assignmentId}` manage assignments. The programming language is immutable after the first completed upload.
- `/assignments/{assignmentId}/uploads` creates an upload session using an `Idempotency-Key` header.
- `/uploads/{uploadId}/parts`, `/uploads/{uploadId}/complete`, and `/uploads/{uploadId}/cancel` manage resumable ZIP upload.
- `/assignments/{assignmentId}/submissions` exposes the ingestion preview.
- `/assignments/{assignmentId}/analysis-runs` creates an immutable analysis configuration.
- `/analysis-runs/{runId}`, `/analysis-runs/{runId}/retry`, and `/analysis-runs/{runId}/cancel` expose run lifecycle operations.
- `/analysis-runs/{runId}/events` is the SSE progress stream.
- `/analysis-runs/{runId}/comparisons` and `/comparisons/{comparisonId}` expose ranked pairs and evidence.
- `/comparisons/{comparisonId}/review` stores a human review independently from similarity scores.
- `/analysis-runs/{runId}/reports` creates or lists PDF, HTML, and CSV reports.

## Error format

Errors use `application/problem+json` and this stable envelope:

```json
{
  "type": "https://antiplagiarism.local/problems/upload-invalid-archive",
  "title": "Invalid ZIP archive",
  "status": 422,
  "detail": "The archive contains an unsafe path.",
  "instance": "/v1/uploads/019.../complete",
  "code": "UPLOAD_INVALID_ARCHIVE",
  "requestId": "019...",
  "errors": [{ "field": "archive", "code": "UNSAFE_PATH" }]
}
```

`code` is the machine contract and is never localized. `title` and `detail` are English UI-safe messages and must not expose stack traces, credentials, SQL, object keys, or student source code. Validation failures use 400, authentication failures 401, ownership failures 404 to avoid resource disclosure, conflicts 409, semantic archive errors 422, throttling 429, and unexpected failures 500.

## Protobuf v1 policy

The source of truth is `proto/antiplagiarism/analysis/v1/analysis.proto`. Buf validates style and generates checked-in Go and TypeScript code with locally executed, version-pinned plugins.

- Package names include a major version; incompatible changes require a new `v2` package.
- Existing field numbers and RPC names are never changed or reused.
- Removed fields are marked `reserved` by number and name.
- New fields are optional under proto3 semantics and consumers must tolerate unknown fields and enum values.
- New enum values are appended; `*_UNSPECIFIED = 0` remains the safe default.
- CI regenerates both targets and fails when checked-in output is stale.
- `RunAnalysis(AnalysisRequest) returns (stream AnalysisEvent)` is the only analysis stream.
- Cancellation is idempotent through `CancelAnalysis`; capabilities are queried through `GetCapabilities`.
- Liveness and readiness use the standard `grpc.health.v1.Health` unary service. The overall service and the fully qualified analysis service name must both report `SERVING` before work is accepted.

The analyzer never receives database credentials and never writes durable run state directly. It reads source bundles by opaque object key, streams progress/results to the orchestrator, and may write artifacts only through the S3-compatible storage contract.

`AnalysisRequest.source_bundle_object_keys` carries two or more per-submission bundles for a
batch comparison. The singular `source_bundle_object_key` remains a compatibility field for
older clients, but cannot form a valid comparison on its own. A coarse-grained algorithm job
contains exactly one `AlgorithmConfiguration`; the orchestrator creates separate durable jobs
when a run enables several algorithms. `result_object_prefix` is an opaque, orchestrator-owned
prefix. The analyzer appends a deterministic content identity and never embeds user-controlled
names in a key.

Source bundles are gzip-compressed JSON with `formatVersion: 1`, a stable submission key, and
files containing path, encoding, content, and SHA-256 checksum. Analysis artifacts are
gzip-compressed JSON and include schema, analyzer, parser, normalization, algorithm, and
representation versions. The analyzer verifies each file checksum before parsing. Object bytes
remain authoritative in MinIO; the orchestrator stores artifact metadata, checksum, and the
queryable `ComparisonResult` projection in PostgreSQL after receiving the final stream event.

## SSE event contract

The endpoint uses `Content-Type: text/event-stream`, disables proxy buffering, and sends these event kinds: `snapshot`, `run.status`, `job.status`, `progress`, `result.available`, `run.completed`, `run.failed`, and `heartbeat`.

Every durable event has:

- `id`: a monotonically increasing decimal sequence scoped to the run;
- `event`: one of the stable event kinds;
- `data`: JSON containing `schemaVersion`, `runId`, `occurredAt`, and event-specific data.

The first connection returns a `snapshot`. A reconnect sends `Last-Event-ID`; the API replays later durable events, or sends a fresh snapshot when the requested history has expired. A comment heartbeat (`: heartbeat`) is emitted every 15 seconds and has no event ID. The browser falls back to `GET /analysis-runs/{runId}` polling after repeated stream failures. Delivery is at least once, so clients deduplicate by `(runId, id)`.

## State machines

Transitions are compare-and-set database updates. Terminal states never transition. Repeated requests that target the already reached state return the current representation.

### Upload session

`CREATED -> UPLOADING -> VERIFYING -> COMPLETED`

- `CREATED` or `UPLOADING` may become `CANCELED` or `FAILED`.
- `VERIFYING` may become `FAILED`.
- Only `COMPLETED` may create an ingestion manifest.

### Ingestion

`PENDING -> SCANNING -> EXTRACTING -> INDEXING -> COMPLETED`

- Any non-terminal state may become `FAILED`.
- A retry creates a new ingestion attempt; it does not rewrite the previous manifest.

### Analysis run

`QUEUED -> RUNNING -> COMPLETED`

- `RUNNING` may become `PARTIALLY_COMPLETED` when at least one algorithm succeeded and another permanently failed.
- `QUEUED` or `RUNNING` may become `CANCELED` or `FAILED`.
- Retry creates a new run linked through `retryOfRunId`; completed results remain immutable.

### Algorithm job

`QUEUED -> RUNNING -> SUCCEEDED`

- `RUNNING -> RETRYING -> QUEUED` is allowed while `attempt < maxAttempts`.
- `QUEUED`, `RUNNING`, or `RETRYING` may become `CANCELED`.
- Exhausted attempts become `FAILED`.

## Idempotency

Mutating create/complete/retry/cancel operations require an `Idempotency-Key` scoped to the authenticated user, operation, and parent resource. The API stores a request hash, response status/body reference, and expiry in PostgreSQL.

- Reusing a key with the same canonical request returns the original result.
- Reusing it with different input returns `409 IDEMPOTENCY_KEY_REUSED`.
- Upload completion is additionally guarded by archive checksum.
- Queue jobs use a deterministic job ID derived from the durable job UUID.
- Analyzer requests use the durable algorithm-job UUID as `request_id`; duplicate delivery must not create a second result.
- Cancellation is successful when the target is already canceled and conflicts only after another terminal outcome.

## Durable-state ownership

- API owns users, sessions, courses, assignments, upload sessions, ingestion manifests, reviews, reports, idempotency records, and audit events.
- Orchestrator owns transitions for analysis runs and algorithm jobs, but persists them through the shared Prisma package.
- Analyzer owns no PostgreSQL state. Its process memory is disposable.
- PostgreSQL is authoritative for metadata and lifecycle state; Redis is transport/coordination only; object storage is authoritative for uploaded bytes, normalized bundles, evidence artifacts, and rendered reports.

Transaction boundaries are one aggregate transition plus its outbox/audit event. Network calls, ZIP extraction, analyzer work, and report rendering never execute inside a database transaction.

## Object-storage key layout

Keys contain only opaque UUIDs, versions, and checksums—never email addresses, names, course titles, assignment titles, or original filenames.

```text
raw-uploads/{tenantId}/{assignmentId}/{uploadId}/archive.zip
source-bundles/{tenantId}/{assignmentId}/{manifestId}/{submissionId}.tar.zst
analysis-artifacts/{tenantId}/{runId}/{jobId}/{artifactType}/{checksum}
reports/{tenantId}/{runId}/{reportId}/{format}/{checksum}
```

Original names remain protected PostgreSQL metadata. Raw uploads have a short lifecycle; source bundles and reports follow assignment retention policy; partial multipart uploads and abandoned temporary objects are cleaned by scheduled jobs.
