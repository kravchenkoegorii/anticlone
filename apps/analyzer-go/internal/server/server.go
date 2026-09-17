package server

import (
	"context"
	"errors"
	"net"
	"time"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
	analysisservice "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/service"
	"google.golang.org/grpc"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
)

const AnalysisServiceName = "antiplagiarism.analysis.v1.AnalysisService"

func New() (*grpc.Server, *health.Server) {
	grpcServer := grpc.NewServer()
	analysisv1.RegisterAnalysisServiceServer(grpcServer, analysisservice.NewAnalysis())
	healthServer := health.NewServer()
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(AnalysisServiceName, healthpb.HealthCheckResponse_SERVING)
	healthpb.RegisterHealthServer(grpcServer, healthServer)

	return grpcServer, healthServer
}

func Serve(ctx context.Context, listener net.Listener) error {
	grpcServer, healthServer := New()
	stopped := make(chan struct{})

	go func() {
		select {
		case <-ctx.Done():
			healthServer.Shutdown()
			gracefulStop(grpcServer, 10*time.Second)
		case <-stopped:
		}
	}()

	err := grpcServer.Serve(listener)
	close(stopped)
	if errors.Is(err, grpc.ErrServerStopped) {
		return nil
	}

	return err
}

func gracefulStop(grpcServer *grpc.Server, timeout time.Duration) {
	done := make(chan struct{})
	go func() {
		grpcServer.GracefulStop()
		close(done)
	}()

	select {
	case <-done:
	case <-time.After(timeout):
		grpcServer.Stop()
	}
}
