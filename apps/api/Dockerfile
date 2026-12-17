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
    pnpm install --frozen-lockfile --filter @anticlone/api...

FROM dependencies AS development

COPY apps/api apps/api
COPY packages/database packages/database
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @anticlone/database generate && \
    pnpm --filter @anticlone/database build

CMD ["pnpm", "--filter", "@anticlone/api", "dev"]

FROM dependencies AS migrations

COPY packages/database packages/database
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @anticlone/database generate && \
    pnpm --filter @anticlone/database build
WORKDIR /workspace/packages/database
CMD ["pnpm", "migrate:deploy"]

FROM dependencies AS build

COPY apps/api apps/api
COPY packages/database packages/database
RUN DATABASE_URL=postgresql://build:build@localhost:5432/build pnpm --filter @anticlone/database generate && \
    pnpm --filter @anticlone/database build && \
    pnpm --filter @anticlone/api build

FROM node:24.16.0-alpine AS runtime

ENV NODE_ENV=production
ENV API_PORT=3000
WORKDIR /workspace

RUN addgroup -S application && adduser -S application -G application

COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=build /workspace/apps/api/dist ./apps/api/dist
COPY --from=build /workspace/packages/database/node_modules ./packages/database/node_modules
COPY --from=build /workspace/packages/database/package.json ./packages/database/package.json
COPY --from=build /workspace/packages/database/dist ./packages/database/dist

USER application
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
