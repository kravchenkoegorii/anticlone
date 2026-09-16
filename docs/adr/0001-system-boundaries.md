# ADR 0001: System boundaries

- Status: accepted
- Date: 2026-09-16

## Decision

Use four runtime boundaries: React frontend, NestJS HTTP API, NestJS BullMQ
orchestrator, and a stateless Go analyzer. The orchestrator is the only BullMQ
consumer and calls analyzer replicas through versioned gRPC contracts. The Go
service does not access PostgreSQL directly.

Source archives and bundles are addressed by object keys and stored in MinIO or
another S3-compatible store. They are not embedded in queue or protobuf
messages. PostgreSQL remains the durable source of truth; Redis contains queue
and ephemeral progress state.

## Consequences

- Queue implementation details do not leak into Go.
- Analyzer replicas can scale independently.
- NestJS owns idempotency, durable job state, authorization, and SSE delivery.
- Contract generation and compatibility checks become required CI gates.
