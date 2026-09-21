package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strconv"
	"sync"
	"testing"
	"time"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/similarity"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/storage"
	"google.golang.org/grpc/metadata"
)

type recordingStream struct {
	ctx    context.Context
	events []*analysisv1.AnalysisEvent
	mu     sync.Mutex
}

func (stream *recordingStream) Send(event *analysisv1.AnalysisEvent) error {
	stream.mu.Lock()
	defer stream.mu.Unlock()
	stream.events = append(stream.events, event)
	return nil
}

func (stream *recordingStream) SetHeader(metadata.MD) error  { return nil }
func (stream *recordingStream) SendHeader(metadata.MD) error { return nil }
func (stream *recordingStream) SetTrailer(metadata.MD)       {}
func (stream *recordingStream) Context() context.Context     { return stream.ctx }
func (stream *recordingStream) SendMsg(any) error            { return nil }
func (stream *recordingStream) RecvMsg(any) error            { return nil }

func sourceBundle(key, source string) storage.SourceBundle {
	content := []byte(source)
	digest := sha256.Sum256(content)
	return storage.SourceBundle{
		FormatVersion: 1, RulesVersion: "test", SubmissionKey: key, Checksum: "bundle-" + key,
		Files: []storage.SourceFile{{
			Path: "main.ts", Checksum: hex.EncodeToString(digest[:]), Encoding: "UTF-8", Content: content,
		}},
	}
}

func TestGetCapabilitiesReturnsSupportedMatrix(t *testing.T) {
	t.Parallel()

	response, err := NewAnalysis().GetCapabilities(context.Background(), &analysisv1.GetCapabilitiesRequest{})
	if err != nil {
		t.Fatalf("get capabilities: %v", err)
	}
	if got, want := len(response.GetLanguages()), 5; got != want {
		t.Fatalf("languages count = %d, want %d", got, want)
	}
	if got, want := len(response.GetAlgorithms()), 9; got != want {
		t.Fatalf("algorithms count = %d, want %d", got, want)
	}
	if response.GetAnalyzerVersion() == "" {
		t.Fatal("analyzer version must not be empty")
	}
}

func TestRunAnalysisStreamsProgressAndPersistsExactHashEvidence(t *testing.T) {
	t.Parallel()
	store := storage.NewMemoryObjectStore()
	source := "export const sum = (a: number, b: number) => a + b;\n"
	store.Bundles["alice"] = sourceBundle("alice", source)
	store.Bundles["bob"] = sourceBundle("bob", source)
	service := NewAnalysis(store)
	stream := &recordingStream{ctx: context.Background()}
	request := &analysisv1.AnalysisRequest{
		RequestId: "request-1", RunId: "run-1", AssignmentId: "assignment-1",
		Language:               analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
		SourceBundleObjectKeys: []string{"alice", "bob"}, ResultObjectPrefix: "deterministic",
		Algorithms: []*analysisv1.AlgorithmConfiguration{{
			Id:         analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH,
			Parameters: map[string]string{"representation": "tokens"},
		}},
	}
	if err := service.RunAnalysis(request, stream); err != nil {
		t.Fatalf("run analysis: %v", err)
	}
	if len(stream.events) < 2 {
		t.Fatalf("events = %d, want progress and completion", len(stream.events))
	}
	completed := stream.events[len(stream.events)-1]
	if completed.GetStage() != analysisv1.AnalysisStage_ANALYSIS_STAGE_COMPLETED || completed.GetProgressPercent() != 100 {
		t.Fatalf("final event = %#v", completed)
	}
	payload := store.Artifacts[completed.GetResultObjectKey()]
	var artifact ResultArtifact
	if err := json.Unmarshal(payload, &artifact); err != nil {
		t.Fatalf("decode artifact: %v", err)
	}
	if len(artifact.Comparisons) != 1 || artifact.Comparisons[0].Score != 1 || len(artifact.Comparisons[0].Evidence) != 1 {
		t.Fatalf("unexpected exact hash result: %#v", artifact.Comparisons)
	}

	secondStream := &recordingStream{ctx: context.Background()}
	request.RunId = "run-2"
	if err := service.RunAnalysis(request, secondStream); err != nil {
		t.Fatalf("repeat analysis: %v", err)
	}
	if secondStream.events[len(secondStream.events)-1].GetResultObjectKey() != completed.GetResultObjectKey() {
		t.Fatal("same inputs and versions must produce the same artifact key")
	}
}

type blockingStore struct {
	started chan struct{}
}

func (store *blockingStore) ReadSourceBundle(ctx context.Context, _ string) (storage.SourceBundle, error) {
	select {
	case <-store.started:
	default:
		close(store.started)
	}
	<-ctx.Done()
	return storage.SourceBundle{}, ctx.Err()
}

func (*blockingStore) WriteArtifact(context.Context, string, []byte) (int64, error) {
	return 0, errors.New("unexpected artifact write")
}

func TestCancelAnalysisStopsWorkWithoutPublishingSuccess(t *testing.T) {
	t.Parallel()
	store := &blockingStore{started: make(chan struct{})}
	service := NewAnalysis(store)
	stream := &recordingStream{ctx: context.Background()}
	done := make(chan error, 1)
	go func() {
		done <- service.RunAnalysis(&analysisv1.AnalysisRequest{
			RequestId: "request-cancel", RunId: "run-cancel", AssignmentId: "assignment",
			Language:               analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
			SourceBundleObjectKeys: []string{"one", "two"},
			Algorithms: []*analysisv1.AlgorithmConfiguration{{
				Id: analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH,
			}},
		}, stream)
	}()
	select {
	case <-store.started:
	case <-time.After(time.Second):
		t.Fatal("analysis did not begin reading")
	}
	response, err := service.CancelAnalysis(context.Background(), &analysisv1.CancelAnalysisRequest{RunId: "run-cancel"})
	if err != nil || !response.GetAccepted() {
		t.Fatalf("cancel response = %#v, error = %v", response, err)
	}
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("canceled stream: %v", err)
		}
	case <-time.After(time.Second):
		t.Fatal("analysis did not stop after cancellation")
	}
	last := stream.events[len(stream.events)-1]
	if last.GetStage() != analysisv1.AnalysisStage_ANALYSIS_STAGE_CANCELED {
		t.Fatalf("final stage = %s, want canceled", last.GetStage())
	}
	for _, event := range stream.events {
		if event.GetStage() == analysisv1.AnalysisStage_ANALYSIS_STAGE_COMPLETED {
			t.Fatal("canceled analysis published a false success")
		}
	}
}

func TestRunAnalysisRejectsMultipleAlgorithmConfigurations(t *testing.T) {
	t.Parallel()
	service := NewAnalysis()
	stream := &recordingStream{ctx: context.Background()}
	request := &analysisv1.AnalysisRequest{
		RequestId: "request-invalid", RunId: "run-invalid", AssignmentId: "assignment",
		Language:               analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
		SourceBundleObjectKeys: []string{"one", "two"},
		Algorithms: []*analysisv1.AlgorithmConfiguration{
			{Id: analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH},
			{Id: analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH},
		},
	}

	if err := service.RunAnalysis(request, stream); err == nil {
		t.Fatal("multiple algorithm configurations must be rejected")
	}
}

func TestRunAnalysisExecutesEveryAdvertisedAlgorithm(t *testing.T) {
	store := storage.NewMemoryObjectStore()
	store.Bundles["alice"] = sourceBundle("alice", "export const sum = (a: number, b: number) => a + b;\n")
	store.Bundles["bob"] = sourceBundle("bob", "export const total = (x: number, y: number) => { const value = x + y; return value; };\n")
	algorithms := []analysisv1.AlgorithmId{
		analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH,
		analysisv1.AlgorithmId_ALGORITHM_ID_CHARACTER_NGRAM_JACCARD,
		analysisv1.AlgorithmId_ALGORITHM_ID_TOKEN_NGRAM_JACCARD,
		analysisv1.AlgorithmId_ALGORITHM_ID_WINNOWING,
		analysisv1.AlgorithmId_ALGORITHM_ID_GREEDY_STRING_TILING,
		analysisv1.AlgorithmId_ALGORITHM_ID_LONGEST_COMMON_SUBSEQUENCE,
		analysisv1.AlgorithmId_ALGORITHM_ID_AST_SUBTREE,
		analysisv1.AlgorithmId_ALGORITHM_ID_TREE_EDIT_DISTANCE,
		analysisv1.AlgorithmId_ALGORITHM_ID_LEVENSHTEIN,
	}
	for index, algorithm := range algorithms {
		service := NewAnalysis(store)
		stream := &recordingStream{ctx: context.Background()}
		err := service.RunAnalysis(&analysisv1.AnalysisRequest{
			RequestId: "request-algorithm-" + strconv.Itoa(index), RunId: "run-algorithm-" + strconv.Itoa(index), AssignmentId: "assignment",
			Language:               analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
			SourceBundleObjectKeys: []string{"alice", "bob"}, ResultObjectPrefix: "all-algorithms",
			Algorithms: []*analysisv1.AlgorithmConfiguration{{Id: algorithm, Parameters: map[string]string{"representation": "tokens"}}},
		}, stream)
		if err != nil {
			t.Fatalf("algorithm %s: %v", algorithm, err)
		}
		completed := stream.events[len(stream.events)-1]
		payload := store.Artifacts[completed.GetResultObjectKey()]
		var artifact ResultArtifact
		if err := json.Unmarshal(payload, &artifact); err != nil {
			t.Fatalf("decode artifact for %s: %v", algorithm, err)
		}
		if len(artifact.Comparisons) != 1 || artifact.Comparisons[0].Score < 0 || artifact.Comparisons[0].Score > 1 {
			t.Fatalf("invalid result for %s: %#v", algorithm, artifact.Comparisons)
		}
	}
}

func TestSelectCandidatePairsSupportsExactAndFingerprintStrategies(t *testing.T) {
	t.Parallel()
	documents := []similarity.Document{
		{SubmissionKey: "alice", Tokens: []string{"shared", "shared", "shared", "shared", "shared", "shared"}},
		{SubmissionKey: "bob", Tokens: []string{"shared", "shared", "shared", "shared", "shared", "shared"}},
		{SubmissionKey: "carol", Tokens: []string{"unique", "tokens", "only", "for", "this", "student"}},
	}
	all, allStats, err := selectCandidatePairs(documents, map[string]string{"candidateStrategy": "all-pairs"})
	if err != nil || len(all) != 3 || allStats.AllPairs != 3 || allStats.CandidatePairs != 3 {
		t.Fatalf("all pairs = %#v, stats = %#v, err = %v", all, allStats, err)
	}
	selected, stats, err := selectCandidatePairs(documents, map[string]string{
		"candidateStrategy": "inverted-fingerprints", "candidateMinShared": "1",
		"candidateMaxFrequency": "2", "candidateMinLengthRatio": "0.5",
	})
	if err != nil || len(selected) != 1 || selected[0] != [2]int{0, 1} || stats.CandidatePairs != 1 {
		t.Fatalf("selected = %#v, stats = %#v, err = %v", selected, stats, err)
	}
}
