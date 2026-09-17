package main

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/healthcheck"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/server"
)

func main() {
	slog.SetDefault(slog.New(slog.NewJSONHandler(os.Stdout, nil)).With("service", "analyzer"))

	if len(os.Args) > 1 && os.Args[1] == "healthcheck" {
		runHealthCheck()
		return
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	address := os.Getenv("ANALYZER_GRPC_ADDRESS")
	if address == "" {
		address = ":50051"
	}

	listener, err := net.Listen("tcp", address)
	if err != nil {
		slog.Error("failed to bind gRPC listener", "address", address, "error", err)
		os.Exit(1)
	}

	slog.Info("analyzer gRPC server started", "address", listener.Addr().String())
	if err := server.Serve(ctx, listener); err != nil && !errors.Is(err, context.Canceled) {
		slog.Error("analyzer gRPC server stopped with an error", "error", err)
		os.Exit(1)
	}
}

func runHealthCheck() {
	target := os.Getenv("ANALYZER_HEALTH_TARGET")
	if target == "" {
		target = "127.0.0.1:50051"
	}

	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	if err := healthcheck.Check(ctx, target); err != nil {
		slog.Error("analyzer health check failed", "target", target, "error", err)
		os.Exit(1)
	}
}
