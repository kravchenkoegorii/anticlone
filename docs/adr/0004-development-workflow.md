# ADR 0004: Development workflow

- Status: accepted
- Date: 2026-09-16

## Decision

Use `main` as the protected integration branch. Implementation work is grouped into small feature branches and reviewable pull requests once the initial repository bootstrap is pushed. Every pull request must pass formatting, lint, type-check, build, tests, Prisma validation, and Compose validation.

No generated Prisma client, build output, local environment files, uploaded source archives, or experimental artifacts are committed. Schema changes are committed as reviewed Prisma migrations.

## Consequences

- The initial bootstrap is the repository baseline.
- Later work can be split by vertical slice without rewriting history.
- Dependency updates are proposed by Dependabot and reviewed like normal changes.
