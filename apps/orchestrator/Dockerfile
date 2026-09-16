FROM node:24.16.0-alpine AS dependencies

ENV PNPM_HOME=/pnpm
ENV PATH=$PNPM_HOME:$PATH
WORKDIR /workspace

RUN corepack enable && corepack prepare pnpm@12.4.2 --activate

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/package.json
COPY apps/orchestrator/package.json apps/orchestrator/package.json
COPY apps/web/package.json apps/web/package.json
COPY packages/database/package.json packages/database/package.json

RUN pnpm install --frozen-lockfile --filter @antiplagiarism/orchestrator...

FROM dependencies AS build

COPY apps/orchestrator apps/orchestrator
RUN pnpm --filter @antiplagiarism/orchestrator build

FROM node:24.16.0-alpine AS runtime

ENV NODE_ENV=production
ENV ORCHESTRATOR_PORT=3001
WORKDIR /workspace

RUN addgroup -S application && adduser -S application -G application

COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/orchestrator/node_modules ./apps/orchestrator/node_modules
COPY --from=build /workspace/apps/orchestrator/package.json ./apps/orchestrator/package.json
COPY --from=build /workspace/apps/orchestrator/dist ./apps/orchestrator/dist

USER application
EXPOSE 3001
CMD ["node", "apps/orchestrator/dist/main.js"]
