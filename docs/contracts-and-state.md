# Contracts, state machines, and durable-state ownership

This document describes the current HTTP and gRPC interfaces and durable-state ownership.
See the [project overview](project-overview.md) for the code map.

## REST API v1

Public endpoints are rooted at `/v1`. JSON fields use `camelCase`, IDs are opaque, and timestamps
use ISO 8601 UTC strings. Controllers and their DTOs in [apps/api/src](../apps/api/src/)
define endpoint payloads. Guarded write operations use the CSRF token from the browser session.

### Main resources

- `/auth/csrf`, `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, and `/auth/me` cover CSRF and browser sessions.
- `/courses`, `/courses/{courseId}`, `/courses/{courseId}/assignments`, and
  `/assignments/{assignmentId}` cover courses and assignments.
- `POST /assignments/{assignmentId}/uploads` creates a session. `GET /uploads/{uploadId}`
  retrieves it. Use `POST /uploads/{uploadId}/parts/presign` for part URLs,
  `POST /uploads/{uploadId}/complete` to finish, and `DELETE /uploads/{uploadId}` to cancel.
- `POST /uploads/{uploadId}/ingest` creates an ingestion preview.
  `GET /ingestion-manifests/{manifestId}` retrieves it, and
  `POST /ingestion-manifests/{manifestId}/confirm` creates source bundles.
- `POST /assignments/{assignmentId}/analysis-runs` creates a run. `GET /analysis-runs/{runId}`
  returns status, jobs, ranked pairs and evidence metadata. Retry and cancel use
  `POST /analysis-runs/{runId}/retry` and `POST /analysis-runs/{runId}/cancel`.
  `DELETE /analysis-runs/{runId}` removes a terminal run.
  Creation accepts optional non-negative integers `lcsMaxTokens` (600),
  `gstMaxTokens` (1200), and `treeEditMaxNodes` (500). A positive value caps
  each input unit at that prefix length. Zero uses the full input for that
  method. Retry preserves the recorded settings and uses defaults for older runs.
- `GET /analysis-runs/{runId}/events` streams progress. `GET /overview` returns dashboard data.
- `GET /comparison-results/{resultId}/source` returns source for a pair.
  `PATCH /comparison-results/{resultId}/review` stores the instructor's label and comment.
- `GET /analysis-runs/{runId}/export/{format}` renders a CSV, HTML or PDF download on request.

## Error format

The API uses NestJS HTTP exceptions. Standard validation failures return 400 with a message
or an array of messages. Ingestion can return 400 with an archive error `code` and `message`.
See the feature service for endpoint-specific errors and
[api.ts](../apps/web/src/app/api.ts) for browser error handling.

## Protobuf v1 policy

The source of truth is `proto/anticlone/analysis/v1/analysis.proto`. Buf validates style and generates checked-in Go and TypeScript code with locally executed, version-pinned plugins.

- Package names include a major version; incompatible changes require a new `v2` package.
- Existing field numbers and RPC names are never changed or reused.
- Removed fields are marked `reserved` by number and name.
- New fields are optional under proto3 semantics and consumers must tolerate unknown fields and enum values.
- New enum values are appended; `*_UNSPECIFIED = 0` remains the safe default.
- CI regenerates both targets and fails when checked-in output is stale.
- `RunAnalysis(AnalysisRequest) returns (stream AnalysisEvent)` is the only analysis stream.
- Cancellation is idempotent through `CancelAnalysis`; capabilities are queried through `GetCapabilities`.
- The server registers the standard `grpc.health.v1.Health` service under the overall and
  fully qualified analyzer service names. The Compose analyzer healthcheck queries
  `anticlone.analysis.v1.AnalysisService`.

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

The endpoint uses `Content-Type: text/event-stream` and disables proxy buffering. Durable
events include `run.status`, `job.status`, `progress`, `result.available`,
`run.completed`, and `run.failed`.

Every durable event has:

- `id`: a monotonically increasing decimal sequence scoped to the run;
- `event`: one of the stable event kinds;
- `data`: JSON containing `schemaVersion`, `runId`, `occurredAt`, and event-specific data.

With no usable `Last-Event-ID`, the API sends a `snapshot` and then streams durable events.
On reconnect it reads events after the supplied sequence. The stream sends a comment heartbeat
(`: heartbeat`) every 15 seconds without an event ID. The browser refreshes the run snapshot
in response to SSE and polls `GET /analysis-runs/{runId}` while the run is active.

A capped comparison that uses a prefix sets `truncated: true` in the analyzer artifact.
The `result.available` event records `truncatedPairs` per job, which the run response
exposes for the UI. A pair contributes to the count if any compared unit was truncated.

Source fragments carry an evidence `kind`. `gst-tile` maps a matched token block
to each submission's original file and line range. `shared-source-lines` identifies
matching original text after trimming line whitespace. File and line coordinates follow
the left and right submissions in the stored pair. The UI highlights fragments in
Original view and asks for a fresh analysis when an older run has only unversioned coordinates.

## State machines

See the [Prisma schema](../packages/database/prisma/schema.prisma) for all persisted enum values.
The main paths below describe the feature services.

### Upload session

`UPLOADING -> VERIFYING -> COMPLETED`

- The cancellation endpoint aborts the multipart upload and records `CANCELED`. Repeating
  cancellation returns the canceled session. A completed upload cannot be canceled.
- Only `COMPLETED` may create an ingestion manifest.

### Ingestion

`SCANNING -> READY_FOR_REVIEW -> CONFIRMED -> READY_FOR_ANALYSIS`

- A scan failure records `FAILED`. A new attempt creates a new manifest.
- Confirmation writes the selected files to source bundles. Repeating confirmation for an already
  finalized manifest returns that manifest.

### Analysis run

`QUEUED -> RUNNING -> COMPLETED`

- `RUNNING` may become `PARTIALLY_COMPLETED` when at least one algorithm succeeded and another permanently failed.
- `QUEUED` or `RUNNING` may become `CANCELED` or `FAILED`.
- Retry creates a new run linked through `retryOfRunId`; completed results remain immutable.

### Algorithm job

`QUEUED -> RUNNING -> SUCCEEDED`

- An attempt can enter `RETRYING`. The worker can claim a job in `QUEUED` or `RETRYING`.
- `QUEUED`, `RUNNING`, or `RETRYING` may become `CANCELED`.
- Exhausted attempts become `FAILED`.

## Idempotency

- Upload completion verifies multipart metadata and final object size, then records the archive's
  SHA-256. Repeating completion returns the completed session.
- Queue jobs use a deterministic job ID derived from the durable job UUID.
- Analyzer requests use the persisted algorithm job's `requestId`.
- Run cancellation updates active states and returns the current run representation.
  Retrying a terminal run creates a new run.

## Durable-state ownership

- The API manages users, sessions, courses, assignments, upload sessions, ingestion manifests,
  reviews and audit events. It also creates, cancels, retries, exports and deletes analysis runs.
- The orchestrator manages processing transitions and projects analyzer results through the shared
  Prisma package.
- Analyzer owns no PostgreSQL state. Its process memory is disposable.
- PostgreSQL is authoritative for metadata, queryable results and lifecycle state. Redis is used
  for transport and coordination. MinIO holds archives, source bundles and analyzer artifacts.

## Object-storage key layout

The following paths are relative to their buckets. The API and orchestrator generate the keys.

```text
raw-uploads/assignments/{assignmentId}/uploads/{uploadId}/archive.zip
source-bundles/assignments/{assignmentId}/submissions/{submissionKeyHash}/{checksum}.source-bundle.json.gz
source-bundles/assignments/{assignmentId}/starter/{checksum}.source-bundle.json.gz
analysis-artifacts/runs/{runId}/{jobId}/{algorithm}-{identityHash}.json.gz
```

Raw ZIP retention is configured per assignment. The API cleans up expired raw archives and upload
sessions. The `reports` bucket is provisioned in Compose, and the current HTTP export handler
renders reports directly from PostgreSQL for download.
