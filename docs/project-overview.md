# AntiClone project overview

AntiClone helps instructors review structural similarity in student source-code submissions.
The application supports the master's research on how code representations, algorithms, and
candidate selection affect detection quality and computational cost. Scores and matched fragments
inform the instructor's review. Each assignment uses one of JavaScript, TypeScript (including TSX),
Python, Java, and Go. The system parses uploaded source without executing it.

## From an uploaded ZIP to review

1. The instructor opens a course assignment, and the browser uploads the ZIP to MinIO using
   multipart URLs from the API. The API verifies the archive and creates an ingestion preview
   on request. Confirmation writes versioned gzip JSON source bundles and records submissions
   and file metadata in PostgreSQL.
2. The API creates an analysis run and one durable job per configured algorithm. The NestJS
   orchestrator consumes BullMQ jobs and streams work through the Go analyzer's gRPC service,
   passing source-bundle object keys.
3. The analyzer reads MinIO bundles, prepares language-specific representations, selects pairs and
   computes scores and matched fragments. It writes compressed result artifacts to MinIO. The
   orchestrator persists queryable scores, evidence, run status and progress events in PostgreSQL.
   Redis provides queue transport and cancellation coordination.
4. The API streams progress over SSE, and the browser also polls active runs. The instructor
   can inspect ranked pairs, a similarity matrix, and side-by-side code, record review decisions,
   and download CSV, HTML, or PDF reports. The run setup allows full-input LCS, GST and AST
   sequence edit comparison via per-method limits of zero. Completed jobs show the count
   of pairs that used prefixes when that count is positive.
   In Original view, selecting a source fragment opens its two files and highlights the
   corresponding lines independently. Scroll synchronization is optional.

## Where to start in the code

- **Web UI**. [App.tsx](../apps/web/src/app/App.tsx) defines the routes and pages. [api.ts](../apps/web/src/app/api.ts)
  handles HTTP calls. See [UploadDialog.tsx](../apps/web/src/app/UploadDialog.tsx) for upload and
  preview, [AnalysisDialog.tsx](../apps/web/src/app/AnalysisDialog.tsx) for run setup and progress,
  [ResultsWorkspace.tsx](../apps/web/src/app/ResultsWorkspace.tsx) for pairs and matrix, and
  [ComparisonWorkspace.tsx](../apps/web/src/app/ComparisonWorkspace.tsx) for source comparison.
- **HTTP API**. [main.ts](../apps/api/src/main.ts) configures NestJS and API versioning. Features
  live under [auth](../apps/api/src/auth/), [courses](../apps/api/src/courses/),
  [uploads](../apps/api/src/uploads/), [ingestion](../apps/api/src/ingestion/), and
  [analysis](../apps/api/src/analysis/). Start with the controller and follow its service and DTOs.
- **Orchestration**. [analysis-worker.service.ts](../apps/orchestrator/src/worker/analysis-worker.service.ts)
  handles job execution, retries, cancellation, and result persistence.
  [analyzer-client.service.ts](../apps/orchestrator/src/worker/analyzer-client.service.ts)
  adapts requests and streamed responses to and from gRPC.
- **Go analyzer**. [cmd/analyzer](../apps/analyzer-go/cmd/analyzer/) starts the server.
  [service/analysis.go](../apps/analyzer-go/internal/service/analysis.go) drives batch analysis.
  Look in [language](../apps/analyzer-go/internal/language/), [similarity](../apps/analyzer-go/internal/similarity/),
  [exacthash](../apps/analyzer-go/internal/exacthash/), and [candidates](../apps/analyzer-go/internal/candidates/)
  for parsers, scoring methods, and candidate selection.
- **Shared types and persistence**. The [Prisma schema](../packages/database/prisma/schema.prisma)
  and [SQL migrations](../packages/database/prisma/migrations/) define persistent data. [Domain
  state helpers](../packages/domain/src/state-machines.ts) provide shared transition rules.
  [analysis.proto](../proto/anticlone/analysis/v1/analysis.proto) defines the analyzer wire
  contract. Run `pnpm contracts:generate` after changing the proto.
- **Infrastructure and verification**. [compose.yaml](../compose.yaml), [compose.dev.yaml](../compose.dev.yaml),
  and [.env.example](../.env.example) define local configuration. Workspace commands live in
  [package.json](../package.json) and CI checks in [ci.yml](../.github/workflows/ci.yml).
  See [local development](local-development.md) for runtime commands and volumes.
- **Research**. Use the [research protocol](research-protocol.md) for hypotheses and metrics,
  the [synthetic corpus](../benchmarks/corpus-v1/README.md) for data and provenance, and
  [benchmarks/scripts](../benchmarks/scripts/) for generators, experiment preparation, and
  execution of the comparison variants on labeled pairs.
  The [master plan](../anticlone-master-plan.md) records the roadmap and acceptance criteria.

See [contracts and state](contracts-and-state.md) for integration details and
[known limitations](known-limitations.md) for the scope of the current system.
