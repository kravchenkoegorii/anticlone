package service

import (
	"context"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
	"google.golang.org/grpc"
	"google.golang.org/grpc/credentials/insecure"
)

func TestDockerAnalyzerProcessesRealSourceBundles(t *testing.T) {
	if os.Getenv("ANALYZER_INTEGRATION") != "1" {
		t.Skip("set ANALYZER_INTEGRATION=1 to run against the Docker analyzer")
	}
	keys := strings.Split(os.Getenv("ANALYZER_SOURCE_BUNDLE_KEYS"), ",")
	if len(keys) < 2 || keys[0] == "" || keys[1] == "" {
		t.Fatal("ANALYZER_SOURCE_BUNDLE_KEYS must contain at least two comma-separated keys")
	}
	connection, err := grpc.NewClient(
		"127.0.0.1:50051",
		grpc.WithTransportCredentials(insecure.NewCredentials()),
	)
	if err != nil {
		t.Fatalf("connect to analyzer: %v", err)
	}
	t.Cleanup(func() { _ = connection.Close() })
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	stream, err := analysisv1.NewAnalysisServiceClient(connection).RunAnalysis(ctx, &analysisv1.AnalysisRequest{
		RequestId: "docker-smoke-request", RunId: "docker-smoke-run", AssignmentId: "docker-smoke-assignment",
		Language:               analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
		SourceBundleObjectKeys: keys, ResultObjectPrefix: "smoke/stage-7",
		Algorithms: []*analysisv1.AlgorithmConfiguration{{
			Id:         analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH,
			Parameters: map[string]string{"representation": "tokens"},
		}},
	})
	if err != nil {
		t.Fatalf("start analysis: %v", err)
	}
	var final *analysisv1.AnalysisEvent
	for {
		event, receiveErr := stream.Recv()
		if receiveErr == io.EOF {
			break
		}
		if receiveErr != nil {
			t.Fatalf("receive analysis event: %v", receiveErr)
		}
		final = event
	}
	if final == nil || final.GetStage() != analysisv1.AnalysisStage_ANALYSIS_STAGE_COMPLETED {
		t.Fatalf("final event = %#v, want completed", final)
	}
	if final.GetResultObjectKey() == "" {
		t.Fatal("completed event did not include a result artifact key")
	}
	t.Logf("result artifact: %s", final.GetResultObjectKey())
}
