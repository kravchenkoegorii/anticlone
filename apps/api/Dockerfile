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

RUN pnpm install --frozen-lockfile --filter @antiplagiarism/api...

FROM dependencies AS build

COPY apps/api apps/api
RUN pnpm --filter @antiplagiarism/api build

FROM node:24.16.0-alpine AS runtime

ENV NODE_ENV=production
ENV API_PORT=3000
WORKDIR /workspace

RUN addgroup -S application && adduser -S application -G application

COPY --from=build /workspace/node_modules ./node_modules
COPY --from=build /workspace/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /workspace/apps/api/package.json ./apps/api/package.json
COPY --from=build /workspace/apps/api/dist ./apps/api/dist

USER application
EXPOSE 3000
CMD ["node", "apps/api/dist/main.js"]
