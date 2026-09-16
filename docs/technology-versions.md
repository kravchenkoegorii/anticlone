# Technology versions

Checked on 2026-09-16 against official release documentation and package
registries.

| Component  | Pinned line            | Reason                                                                                                   |
| ---------- | ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Node.js    | 24 LTS (`>=24.15 <25`) | Supported by NestJS 12 generators and Vite 8                                                             |
| pnpm       | 12.4.2                 | Current stable package manager                                                                           |
| TypeScript | 6.0.3                  | Latest stable compiler supported by typescript-eslint; TypeScript 7 is deferred until lint support lands |
| NestJS     | 12.0.x                 | Current stable framework line                                                                            |
| Prisma ORM | 7.10.0                 | Latest stable pair for CLI, adapter, and client generator; Prisma 8 is RC                                |
| React      | 19.3.0                 | Current stable UI runtime                                                                                |
| Vite       | 8.3.0                  | Current stable build tool                                                                                |
| Go         | 1.27                   | Current installed stable toolchain                                                                       |
| ESLint     | 10.10.0                | Flat-config linting                                                                                      |
| Prettier   | 3.9.7                  | Deterministic formatting                                                                                 |

Exact JavaScript dependency versions are recorded in `package.json` files and
`pnpm-lock.yaml`. Container image tags are recorded in `compose.yaml` and will
be upgraded only through a reviewed dependency update.
