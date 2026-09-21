package server

import (
	"context"
	"errors"
	"log/slog"
	"net"
	"time"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
	analysisservice "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/service"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/health"
	healthpb "google.golang.org/grpc/health/grpc_health_v1"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

const AnalysisServiceName = "antiplagiarism.analysis.v1.AnalysisService"

func New(services ...analysisv1.AnalysisServiceServer) (*grpc.Server, *health.Server) {
	grpcServer := grpc.NewServer(
		grpc.ChainUnaryInterceptor(loggingUnaryInterceptor),
		grpc.ChainStreamInterceptor(loggingStreamInterceptor),
	)
	var analysis analysisv1.AnalysisServiceServer = analysisservice.NewAnalysis()
	if len(services) > 0 && services[0] != nil {
		analysis = services[0]
	}
	analysisv1.RegisterAnalysisServiceServer(grpcServer, analysis)
	healthServer := health.NewServer()
	healthServer.SetServingStatus("", healthpb.HealthCheckResponse_SERVING)
	healthServer.SetServingStatus(AnalysisServiceName, healthpb.HealthCheckResponse_SERVING)
	healthpb.RegisterHealthServer(grpcServer, healthServer)

	return grpcServer, healthServer
}

func loggingUnaryInterceptor(
	ctx context.Context,
	req any,
	info *grpc.UnaryServerInfo,
	handler grpc.UnaryHandler,
) (any, error) {
	startedAt := time.Now()
	response, err := handler(ctx, req)
	logRPC(ctx, info.FullMethod, time.Since(startedAt), err)
	return response, err
}

func loggingStreamInterceptor(
	srv any,
	stream grpc.ServerStream,
	info *grpc.StreamServerInfo,
	handler grpc.StreamHandler,
) error {
	startedAt := time.Now()
	err := handler(srv, stream)
	logRPC(stream.Context(), info.FullMethod, time.Since(startedAt), err)
	return err
}

func logRPC(ctx context.Context, method string, duration time.Duration, err error) {
	code := status.Code(err)
	attributes := []any{
		"method", method,
		"status", code.String(),
		"duration_ms", duration.Milliseconds(),
	}
	attributes = append(attributes, correlationAttributes(ctx)...)
	if err != nil && code != codes.Canceled {
		attributes = append(attributes, "error", err)
		slog.Error("grpc.request.completed", attributes...)
		return
	}
	slog.Info("grpc.request.completed", attributes...)
}

func correlationAttributes(ctx context.Context) []any {
	values := metadata.ValueFromIncomingContext(ctx, "x-request-id")
	attributes := make([]any, 0, 6)
	if len(values) > 0 {
		attributes = append(attributes, "request_id", values[0])
	}
	values = metadata.ValueFromIncomingContext(ctx, "x-run-id")
	if len(values) > 0 {
		attributes = append(attributes, "run_id", values[0])
	}
	values = metadata.ValueFromIncomingContext(ctx, "x-job-id")
	if len(values) > 0 {
		attributes = append(attributes, "job_id", values[0])
	}
	return attributes
}

func Serve(ctx context.Context, listener net.Listener, services ...analysisv1.AnalysisServiceServer) error {
	grpcServer, healthServer := New(services...)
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
