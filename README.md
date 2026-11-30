# AntiClone

AntiClone is a research-oriented web system for detecting and explaining
structural similarity in student source-code submissions. It helps instructors
review suspicious pairs; it does not make an automatic plagiarism verdict.

## What is implemented

The monorepo contains a working local product stack with:

- a React/Vite frontend;
- a NestJS API;
- a separate NestJS analysis orchestrator;
- a Go analysis service boundary;
- Prisma/PostgreSQL persistence;
- Redis/BullMQ orchestration;
- MinIO object storage;
- versioned protobuf contracts;
- resumable ZIP upload, safe ingest preview and source-bundle storage;
- durable analysis runs, realtime progress, eight explainable methods and candidate search;
- pair/matrix results, synchronized source comparison, review decisions and CSV/HTML/PDF exports.

The analyzer supports JavaScript, TypeScript (including TSX), Python, Java, and
Go. Each assignment uses one language.

## Comparison methods

Standard analysis runs use eight methods: Exact Hash, character n-gram Jaccard, token
n-gram Jaccard, Winnowing, Greedy String Tiling, LCS, AST node n-gram Jaccard,
and edit distance over AST node sequences.
The analysis dialog exposes the LCS, GST and AST sequence edit limits. Set
a limit to `0` to compare the full input. See the [research protocol](docs/research-protocol.md)
for the separate subtree-hash and exact ordered-tree experiments.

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

Open the [local UI](http://localhost:5173). For source-mounted hot reload, use
`pnpm compose:dev`. See [local development](docs/local-development.md) for
health endpoints, Go rebuilds, storage layout, and reset instructions.

The product UI is English. Project planning notes may use Russian, while the
future thesis text is planned in Ukrainian.

## Documentation

- [Project overview](docs/project-overview.md) — end-to-end workflow and code locations
- [Contracts and state](docs/contracts-and-state.md) — REST, gRPC, progress, and storage
- [Operations runbook](docs/runbook.md) — recovery and demo resets
- [Architecture decisions](docs/adr/) and [toolchain versions](docs/technology-versions.md)
- [Research protocol](docs/research-protocol.md) and [master plan](anticlone-master-plan.md)
- [GitLab laboratory study](docs/gitlab-lab-study.md) — coverage, comparison results, and reproducibility
- [Repository instructions for coding agents](AGENTS.md)

## Verification

```bash
pnpm test
pnpm typecheck
pnpm lint
pnpm format:check
pnpm contracts:check
pnpm audit --prod
pnpm compose:smoke
```

See [known limitations](docs/known-limitations.md) before interpreting scores or preparing an experiment.

## License

MIT
