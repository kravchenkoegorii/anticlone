package service

import (
	"context"
	"testing"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
)

func TestGetCapabilitiesReturnsSupportedMatrix(t *testing.T) {
	t.Parallel()

	response, err := NewAnalysis().GetCapabilities(context.Background(), &analysisv1.GetCapabilitiesRequest{})
	if err != nil {
		t.Fatalf("get capabilities: %v", err)
	}
	if got, want := len(response.GetLanguages()), 5; got != want {
		t.Fatalf("languages count = %d, want %d", got, want)
	}
	if got, want := len(response.GetAlgorithms()), 8; got != want {
		t.Fatalf("algorithms count = %d, want %d", got, want)
	}
	if response.GetAnalyzerVersion() == "" {
		t.Fatal("analyzer version must not be empty")
	}
}
