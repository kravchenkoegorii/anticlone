FROM golang:1.27.1-alpine AS build

WORKDIR /src
RUN apk add --no-cache build-base

COPY go.mod go.sum ./
RUN go mod download

COPY . .
RUN CGO_ENABLED=1 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/analyzer ./cmd/analyzer

FROM alpine:3.23 AS runtime

RUN addgroup -S application && adduser -S application -G application
COPY --from=build /out/analyzer /usr/local/bin/analyzer

USER application
EXPOSE 50051
HEALTHCHECK --interval=5s --timeout=3s --retries=10 CMD ["/usr/local/bin/analyzer", "healthcheck"]
ENTRYPOINT ["/usr/local/bin/analyzer"]
