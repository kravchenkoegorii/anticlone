FROM golang:1.27.1-alpine AS dependencies

WORKDIR /src
RUN apk add --no-cache build-base

COPY go.mod go.sum ./
RUN --mount=type=cache,target=/go/pkg/mod go mod download

FROM dependencies AS development

COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build \
    --mount=type=cache,target=/go/pkg/mod \
    go build -o /usr/local/bin/analyzer ./cmd/analyzer
CMD ["/usr/local/bin/analyzer"]

FROM dependencies AS build

COPY . .
RUN --mount=type=cache,target=/root/.cache/go-build \
    --mount=type=cache,target=/go/pkg/mod \
    CGO_ENABLED=1 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/analyzer ./cmd/analyzer

FROM alpine:3.23 AS runtime

RUN addgroup -S application && adduser -S application -G application
COPY --from=build /out/analyzer /usr/local/bin/analyzer

USER application
EXPOSE 50051
HEALTHCHECK --interval=5s --timeout=3s --retries=10 CMD ["/usr/local/bin/analyzer", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/analyzer"]
