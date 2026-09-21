FROM node:24.16.0-alpine AS dependencies

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@12.4.2 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/orchestrator/package.json apps/orchestrator/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/contracts/package.json packages/contracts/package.json
COPY packages/database/package.json packages/database/package.json
COPY packages/domain/package.json packages/domain/package.json

RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --frozen-lockfile --filter @antiplagiarism/orchestrator...

FROM dependencies AS development

COPY apps/orchestrator apps/orchestrator
COPY packages/contracts packages/contracts
COPY packages/database packages/database
COPY packages/domain packages/domain
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @antiplagiarism/database generate && \
    pnpm --filter @antiplagiarism/contracts build && \
    pnpm --filter @antiplagiarism/database build && \
    pnpm --filter @antiplagiarism/domain build

CMD ["pnpm", "--filter", "@antiplagiarism/orchestrator", "dev"]

FROM dependencies AS build

COPY apps/orchestrator apps/orchestrator
COPY packages/contracts packages/contracts
COPY packages/database packages/database
COPY packages/domain packages/domain
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @antiplagiarism/database generate && \
    pnpm --filter @antiplagiarism/contracts build && \
    pnpm --filter @antiplagiarism/database build && \
    pnpm --filter @antiplagiarism/domain build && \
    pnpm --filter @antiplagiarism/orchestrator build

FROM node:24.16.0-alpine AS runtime

ENV NODE_ENV=production
ENV ORCHESTRATOR_PORT=3001
WORKDIR /workspace

RUN addgroup -S application && adduser -S application -G application

COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/orchestrator/node_modules ./apps/orchestrator/node_modules
COPY --from=build /workspace/apps/orchestrator/package.json ./apps/orchestrator/package.json
COPY --from=build /workspace/apps/orchestrator/dist ./apps/orchestrator/dist
COPY --from=build /workspace/packages/contracts/package.json ./packages/contracts/package.json
COPY --from=build /workspace/packages/contracts/dist ./packages/contracts/dist
COPY --from=build /workspace/packages/contracts/node_modules ./packages/contracts/node_modules
COPY --from=build /workspace/packages/database/node_modules ./packages/database/node_modules
COPY --from=build /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=build /workspace/packages/database/dist ./packages/database/dist
COPY --from=build /workspace/packages/domain/package.json ./packages/domain/package.json
COPY --from=build /workspace/packages/domain/dist ./packages/domain/dist

USER application
EXPOSE 3001
CMD ["node", "apps/orchestrator/dist/main.js"]
