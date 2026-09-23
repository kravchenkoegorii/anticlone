# Operations runbook

## Start and readiness

1. Copy `.env.example` to `.env` and replace all development secrets before exposing the stack.
2. Start the complete local stack with `pnpm compose:up`.
3. Check API readiness at `http://localhost:3000/v1/health/ready`, orchestrator readiness at `http://localhost:3001/health/ready`, and the UI at `http://localhost:5173`.

## Stuck or failed analysis run

1. Open the run and inspect each algorithm job plus its error code.
2. For a transient worker or storage failure, use the run retry action; do not create a parallel replacement run before the original reaches a terminal state.
3. For an active run that must stop, cancel it. Terminal runs can then be deleted by an instructor or owner; deletion removes queue jobs, reports and analyzer artifacts and writes an audit event.
4. Check `docker compose logs api orchestrator analyzer` for service failures. Logs intentionally redact source, credentials, tokens and stack traces.
5. Confirm Redis, PostgreSQL and MinIO readiness before retrying. Do not delete database or object-storage volumes as a recovery step unless the environment is explicitly a disposable demo.

## Safe demo reset

Use a dedicated disposable Compose project or remove individual demo courses from the UI. The local persistent-volume reset command documented in `docs/local-development.md` is destructive and must never be used against production data.

## Reporting an issue

Record the run ID, assignment ID, affected algorithm, event/error code, time window and Docker service state. Do not attach student source code or authentication material to logs or public issues.
