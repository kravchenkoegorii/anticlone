# Antiplagitarism

Antiplagitarism is a research-oriented web system for detecting and explaining
structural similarity in student source-code submissions. It helps instructors
review suspicious pairs; it does not make an automatic plagiarism verdict.

## Current status

The repository is in the implementation phase. The initial monorepo contains:

- a React/Vite frontend;
- a NestJS API;
- a separate NestJS analysis orchestrator;
- a Go analysis service boundary;
- Prisma/PostgreSQL persistence;
- Redis/BullMQ orchestration;
- MinIO object storage;
- versioned protobuf contracts.

Supported structured-analysis profiles planned for the MVP are JavaScript,
TypeScript, Python, Java, and Go. One assignment uses one language. C, C++, and
C# are intentionally deferred.

## Comparison methods

The MVP targets eight methods: Exact Hash, character n-gram Jaccard, token
n-gram Jaccard, Winnowing, Greedy String Tiling, LCS, AST subtree/vector
similarity, and Tree Edit Distance. Graph-based CFG/PDG analysis is out of
scope.

## Prerequisites

- Node.js 24 LTS
- pnpm 12
- Go 1.27
- Docker with Docker Compose

## Quick start

```bash
cp .env.example .env
pnpm install
pnpm compose:up
```

For source-mounted hot reload, use `pnpm compose:dev`. See
`docs/local-development.md` for health endpoints, automatic Go rebuilds, storage layout,
and the explicit destructive reset command.

The product UI is English. Project planning notes may use Russian, while the
future thesis text is planned in Ukrainian.

## Documentation

- `antiplagiarism-master-plan.md` — implementation and research roadmap
- `docs/adr/` — architecture decisions
- `docs/technology-versions.md` — pinned toolchain and dependency rationale
- `proto/antiplagiarism/analysis/v1/analysis.proto` — analyzer contract

## Current limitations

- The current commit is an executable foundation, not the finished product.
- Upload, safe ZIP ingest, authentication, and comparison execution are the next vertical slices.
- Structured comparison is limited to the five declared language profiles.
- The system never treats a similarity score as proof of plagiarism.

## License

MIT
