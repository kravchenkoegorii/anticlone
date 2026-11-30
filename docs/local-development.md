# Local development and infrastructure

## Production-like Compose stack

Copy `.env.example` to `.env`, then start the complete stack:

```bash
pnpm compose:up
```

The one-shot `migrate` service applies committed Prisma migrations before the API and
orchestrator start. The `minio-init` service idempotently creates `raw-uploads`,
`source-bundles`, `analysis-artifacts`, and `reports`, then applies browser CORS only to
the configured local UI origins (`localhost` and `127.0.0.1` by default). CORS is configured at the MinIO API level because this
server release does not implement the bucket-level S3 CORS operation.

Multipart ZIP uploads use 8 MiB parts and three browser workers by default. The API issues
15-minute scoped URLs, limits an archive to 2 GiB and a user to five active sessions, and
expires unfinished sessions after 24 hours. Override these defaults with the `UPLOAD_*`
variables from `.env.example`. Browser state stores only the upload session identifier and
file metadata; part ETags are recovered from MinIO, then checked with sizes and SHA-256 before
the API marks an upload complete. Completion also records the assembled archive's SHA-256.

The analyzer reads confirmed source bundles directly from MinIO and writes compressed,
versioned result artifacts back to the `analysis-artifacts` bucket. Its parser registry supports
JavaScript, TypeScript/TSX, Python, Java, and Go. `ANALYZER_MAX_BUNDLE_BYTES` bounds both the
compressed and decompressed bundle size; `ANALYZER_MAX_PARALLELISM` caps concurrent submission
preprocessing in addition to the Go CPU limit. Analyzer process memory is only an LRU cache, so
restarting the container does not remove source bundles or completed result artifacts.

Use the health endpoints to inspect dependencies:

- API liveness: `http://localhost:3000/v1/health/live`
- API readiness: `http://localhost:3000/v1/health/ready`
- orchestrator liveness: `http://localhost:3001/health/live`
- orchestrator readiness: `http://localhost:3001/health/ready`

The web UI is served at `http://localhost:5173`. Run `pnpm compose:smoke` once the stack
is up to check the web, API, and orchestrator endpoints.

`ANALYSIS_RUNS_PER_HOUR` sets the API's run-creation rate limit per tracker and defaults
to 10. A local batch can use a higher value when recreating the API container.

## Hot-reload development stack

Start the development override with:

```bash
pnpm compose:dev
```

React/Vite and both NestJS processes watch their mounted `src` directories. For automatic
analyzer rebuilds, run `pnpm compose:watch`; the Go container is intentionally rebuilt
instead of installing an unpinned file-watcher binary. The development analyzer is limited
to one CPU and 512 MiB RAM so expensive algorithms fail visibly before deployment.

## Persistent data and reset

PostgreSQL, Redis AOF data, and MinIO objects live in the named volumes `postgres-data`,
`redis-data`, and `minio-data`. A normal `docker compose down` keeps all three.

The Compose project is named `anticlone`. The volumes keep their original
`antiplagitarism_` names so existing courses, uploads, and analysis results remain
available after the rename. Override `POSTGRES_VOLUME_NAME`, `REDIS_VOLUME_NAME`,
and `MINIO_VOLUME_NAME` if the existing stack used a custom project name.

The default PostgreSQL database, user, and MinIO credentials also retain their
existing values. Changing the product name does not migrate database roles or
storage credentials; `.env.example` remains compatible with the existing volumes.

Before starting the renamed stack, stop any containers from either old project:

```bash
docker compose -p antiplagitarism down
docker compose -p antiplagiarism down
```

This command preserves the data volumes. Then start the stack with `pnpm compose:up`.

To intentionally erase all local application data, first stop the stack and then run:

```bash
docker compose down --volumes
```

This reset is destructive and cannot be recovered unless the volumes were backed up.
