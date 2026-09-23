package service

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/cache"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/candidates"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/exacthash"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/similarity"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/storage"
	"google.golang.org/grpc"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const AnalyzerVersion = "0.3.0"

type ResultArtifact struct {
	SchemaVersion        int                            `json:"schemaVersion"`
	AnalyzerVersion      string                         `json:"analyzerVersion"`
	ParserVersion        string                         `json:"parserVersion"`
	NormalizationVersion string                         `json:"normalizationVersion"`
	Algorithm            string                         `json:"algorithm"`
	AlgorithmVersion     string                         `json:"algorithmVersion"`
	Representation       string                         `json:"representation"`
	Parameters           similarity.Parameters          `json:"parameters"`
	CandidateSearch      CandidateSearchStats           `json:"candidateSearch"`
	RunID                string                         `json:"runId"`
	CreatedAt            string                         `json:"createdAt"`
	Submissions          []exacthash.SubmissionArtifact `json:"submissions"`
	Comparisons          []exacthash.Comparison         `json:"comparisons"`
}

type CandidateSearchStats struct {
	Strategy       string `json:"strategy"`
	AllPairs       int    `json:"allPairs"`
	CandidatePairs int    `json:"candidatePairs"`
}

type Analysis struct {
	analysisv1.UnimplementedAnalysisServiceServer
	store       storage.ObjectStore
	adapters    map[string]language.Adapter
	cache       *cache.LRU[exacthash.SubmissionArtifact]
	parallelism int
	mu          sync.Mutex
	runs        map[string]context.CancelFunc
	statuses    map[string]analysisv1.AnalysisRunStatus
}

func NewAnalysis(stores ...storage.ObjectStore) *Analysis {
	var objectStore storage.ObjectStore = storage.NewMemoryObjectStore()
	if len(stores) > 0 && stores[0] != nil {
		objectStore = stores[0]
	}
	parallelism := runtime.GOMAXPROCS(0)
	if raw := strings.TrimSpace(os.Getenv("ANALYZER_MAX_PARALLELISM")); raw != "" {
		if parsed, err := strconv.Atoi(raw); err == nil && parsed > 0 {
			parallelism = min(parallelism, parsed)
		}
	}
	return &Analysis{
		store: objectStore, adapters: language.Registry(),
		cache: cache.NewLRU[exacthash.SubmissionArtifact](128), parallelism: max(1, parallelism),
		runs: make(map[string]context.CancelFunc), statuses: make(map[string]analysisv1.AnalysisRunStatus),
	}
}

func (service *Analysis) GetCapabilities(context.Context, *analysisv1.GetCapabilitiesRequest) (*analysisv1.GetCapabilitiesResponse, error) {
	return &analysisv1.GetCapabilitiesResponse{
		Languages: []analysisv1.ProgrammingLanguage{
			analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_JAVASCRIPT,
			analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT,
			analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_PYTHON,
			analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_JAVA,
			analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_GO,
		},
		Algorithms: []analysisv1.AlgorithmId{
			analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH,
			analysisv1.AlgorithmId_ALGORITHM_ID_CHARACTER_NGRAM_JACCARD,
			analysisv1.AlgorithmId_ALGORITHM_ID_TOKEN_NGRAM_JACCARD,
			analysisv1.AlgorithmId_ALGORITHM_ID_WINNOWING,
			analysisv1.AlgorithmId_ALGORITHM_ID_GREEDY_STRING_TILING,
			analysisv1.AlgorithmId_ALGORITHM_ID_LONGEST_COMMON_SUBSEQUENCE,
			analysisv1.AlgorithmId_ALGORITHM_ID_AST_SUBTREE,
			analysisv1.AlgorithmId_ALGORITHM_ID_TREE_EDIT_DISTANCE,
			analysisv1.AlgorithmId_ALGORITHM_ID_LEVENSHTEIN,
		},
		AnalyzerVersion: AnalyzerVersion,
	}, nil
}

func (service *Analysis) RunAnalysis(request *analysisv1.AnalysisRequest, stream grpc.ServerStreamingServer[analysisv1.AnalysisEvent]) error {
	if request.GetRequestId() == "" || request.GetRunId() == "" || request.GetAssignmentId() == "" {
		return status.Error(codes.InvalidArgument, "request_id, run_id, and assignment_id are required")
	}
	adapter, ok := service.adapters[languageID(request.GetLanguage())]
	if !ok {
		return status.Error(codes.InvalidArgument, "unsupported programming language")
	}
	keys := append([]string(nil), request.GetSourceBundleObjectKeys()...)
	if len(keys) == 0 && request.GetSourceBundleObjectKey() != "" {
		keys = []string{request.GetSourceBundleObjectKey()}
	}
	if len(keys) < 2 {
		return status.Error(codes.InvalidArgument, "at least two source bundle object keys are required")
	}
	algorithm, representation, scope, err := algorithmConfiguration(request.GetAlgorithms())
	if err != nil {
		return status.Error(codes.InvalidArgument, err.Error())
	}
	parameters, err := similarity.ParametersFromMap(request.GetAlgorithms()[0].GetParameters())
	if err != nil {
		return status.Error(codes.InvalidArgument, err.Error())
	}
	prefix := strings.Trim(request.GetResultObjectPrefix(), "/")
	if prefix == "" {
		prefix = "runs/" + request.GetRunId()
	}
	if strings.Contains(prefix, "..") {
		return status.Error(codes.InvalidArgument, "result object prefix is invalid")
	}

	ctx, cancel := context.WithCancel(stream.Context())
	if !service.register(request.GetRunId(), cancel) {
		cancel()
		return status.Error(codes.AlreadyExists, "analysis run is already active")
	}
	terminal := analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_FAILED
	defer func() {
		cancel()
		service.finish(request.GetRunId(), terminal)
	}()
	sequence := uint64(0)
	emit := func(stage analysisv1.AnalysisStage, progress uint32, message, objectKey, errorCode string) error {
		sequence++
		return stream.Send(&analysisv1.AnalysisEvent{
			RequestId: request.GetRequestId(), RunId: request.GetRunId(), Sequence: sequence,
			Stage: stage, ProgressPercent: progress, Message: message,
			ResultObjectKey: objectKey, ErrorCode: errorCode,
		})
	}
	if err := emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_VALIDATING, 5, "Request validated", "", ""); err != nil {
		return err
	}

	bundles := make([]storage.SourceBundle, 0, len(keys))
	seen := make(map[string]struct{}, len(keys))
	for _, key := range keys {
		if ctx.Err() != nil {
			return service.canceled(emit, &terminal)
		}
		bundle, readErr := service.store.ReadSourceBundle(ctx, key)
		if readErr != nil {
			if errors.Is(readErr, context.Canceled) {
				return service.canceled(emit, &terminal)
			}
			return service.failed(emit, "SOURCE_BUNDLE_READ_FAILED", readErr)
		}
		if _, duplicate := seen[bundle.SubmissionKey]; duplicate {
			return service.failed(emit, "DUPLICATE_SUBMISSION", errors.New("duplicate submission key"))
		}
		seen[bundle.SubmissionKey] = struct{}{}
		bundles = append(bundles, bundle)
	}
	if err := emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_PARSING, 25, "Source bundles loaded", "", ""); err != nil {
		return err
	}

	prepared, prepareErr := service.prepareAll(ctx, adapter, bundles, representation)
	if prepareErr != nil {
		if errors.Is(prepareErr, context.Canceled) {
			return service.canceled(emit, &terminal)
		}
		return service.failed(emit, "PREPROCESSING_FAILED", prepareErr)
	}
	if err := emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_NORMALIZING, 60, "Versioned artifacts prepared", "", ""); err != nil {
		return err
	}
	documents := make([]similarity.Document, len(bundles))
	for index, bundle := range bundles {
		if ctx.Err() != nil {
			return service.canceled(emit, &terminal)
		}
		document, documentErr := similarity.Prepare(adapter, bundle, representation)
		if documentErr != nil {
			return service.failed(emit, "PREPROCESSING_FAILED", documentErr)
		}
		documents[index] = document
	}

	pairs, candidateStats, candidateErr := selectCandidatePairs(documents, request.GetAlgorithms()[0].GetParameters())
	if candidateErr != nil {
		return status.Error(codes.InvalidArgument, candidateErr.Error())
	}
	comparisons := make([]exacthash.Comparison, 0, len(pairs))
	for _, pair := range pairs {
		if ctx.Err() != nil {
			return service.canceled(emit, &terminal)
		}
		comparison, compareErr := similarity.CompareScopedWithParameters(algorithm, documents[pair[0]], documents[pair[1]], scope, parameters)
		if compareErr != nil {
			return service.failed(emit, "COMPARISON_FAILED", compareErr)
		}
		comparisons = append(comparisons, comparison)
	}
	if err := emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_COMPARING, 80, algorithm+" comparisons completed", "", ""); err != nil {
		return err
	}

	artifact := ResultArtifact{
		SchemaVersion: 1, AnalyzerVersion: AnalyzerVersion, ParserVersion: language.ParserVersion,
		NormalizationVersion: language.NormalizationVersion, Algorithm: algorithm,
		AlgorithmVersion: similarity.Version(algorithm), Representation: representation, Parameters: parameters, CandidateSearch: candidateStats, RunID: request.GetRunId(),
		CreatedAt: time.Now().UTC().Format(time.RFC3339Nano), Submissions: prepared, Comparisons: comparisons,
	}
	payload, err := json.Marshal(artifact)
	if err != nil {
		return service.failed(emit, "ARTIFACT_ENCODING_FAILED", err)
	}
	identity, err := json.Marshal(struct {
		ParserVersion        string                         `json:"parserVersion"`
		NormalizationVersion string                         `json:"normalizationVersion"`
		AlgorithmVersion     string                         `json:"algorithmVersion"`
		Representation       string                         `json:"representation"`
		Parameters           similarity.Parameters          `json:"parameters"`
		Submissions          []exacthash.SubmissionArtifact `json:"submissions"`
	}{language.ParserVersion, language.NormalizationVersion, similarity.Version(algorithm), representation, parameters, prepared})
	if err != nil {
		return service.failed(emit, "ARTIFACT_IDENTITY_FAILED", err)
	}
	digest := sha256.Sum256(identity)
	objectKey := fmt.Sprintf("%s/%s-%s.json.gz", prefix, algorithm, hex.EncodeToString(digest[:]))
	if _, err := service.store.WriteArtifact(ctx, objectKey, payload); err != nil {
		if errors.Is(err, context.Canceled) {
			return service.canceled(emit, &terminal)
		}
		return service.failed(emit, "ARTIFACT_WRITE_FAILED", err)
	}
	if err := emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_PERSISTING, 95, "Result artifact persisted", objectKey, ""); err != nil {
		return err
	}
	terminal = analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_COMPLETED
	return emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_COMPLETED, 100, "Analysis completed", objectKey, "")
}

func selectCandidatePairs(documents []similarity.Document, values map[string]string) ([][2]int, CandidateSearchStats, error) {
	allPairs := len(documents) * (len(documents) - 1) / 2
	strategy := values["candidateStrategy"]
	if strategy == "" || strategy == "all-pairs" {
		pairs := make([][2]int, 0, allPairs)
		for left := range documents {
			for right := left + 1; right < len(documents); right++ {
				pairs = append(pairs, [2]int{left, right})
			}
		}
		return pairs, CandidateSearchStats{Strategy: "all-pairs", AllPairs: allPairs, CandidatePairs: len(pairs)}, nil
	}
	if strategy == "minhash-lsh" {
		signatureSize, err := positiveInt(values, "minhashSignatureSize", 64)
		if err != nil {
			return nil, CandidateSearchStats{}, err
		}
		bands, err := positiveInt(values, "minhashBands", 8)
		if err != nil {
			return nil, CandidateSearchStats{}, err
		}
		minSharedBands, err := positiveInt(values, "minhashMinSharedBands", 1)
		if err != nil {
			return nil, CandidateSearchStats{}, err
		}
		candidateDocuments := make([]candidates.Document, len(documents))
		indices := make(map[string]int, len(documents))
		for index, document := range documents {
			candidateDocuments[index] = candidates.Document{ID: document.SubmissionKey, Tokens: document.Tokens}
			indices[document.SubmissionKey] = index
		}
		selected := candidates.MinHashLSH(candidateDocuments, signatureSize, bands, minSharedBands)
		pairs := make([][2]int, 0, len(selected))
		for _, pair := range selected {
			left, leftFound := indices[pair.LeftID]
			right, rightFound := indices[pair.RightID]
			if leftFound && rightFound {
				if left > right {
					left, right = right, left
				}
				pairs = append(pairs, [2]int{left, right})
			}
		}
		sort.Slice(pairs, func(left, right int) bool {
			if pairs[left][0] == pairs[right][0] {
				return pairs[left][1] < pairs[right][1]
			}
			return pairs[left][0] < pairs[right][0]
		})
		return pairs, CandidateSearchStats{Strategy: strategy, AllPairs: allPairs, CandidatePairs: len(pairs)}, nil
	}
	if strategy != "inverted-fingerprints" {
		return nil, CandidateSearchStats{}, errors.New("unsupported candidate strategy")
	}
	minShared, err := positiveInt(values, "candidateMinShared", 2)
	if err != nil {
		return nil, CandidateSearchStats{}, err
	}
	maxFrequency, err := positiveInt(values, "candidateMaxFrequency", max(2, len(documents)/5))
	if err != nil {
		return nil, CandidateSearchStats{}, err
	}
	minimumRatio := 0.25
	if raw := values["candidateMinLengthRatio"]; raw != "" {
		minimumRatio, err = strconv.ParseFloat(raw, 64)
		if err != nil || minimumRatio < 0 || minimumRatio > 1 {
			return nil, CandidateSearchStats{}, errors.New("candidateMinLengthRatio must be between 0 and 1")
		}
	}
	candidateDocuments := make([]candidates.Document, len(documents))
	indices := make(map[string]int, len(documents))
	for index, document := range documents {
		candidateDocuments[index] = candidates.Document{ID: document.SubmissionKey, Tokens: document.Tokens}
		indices[document.SubmissionKey] = index
	}
	selected := candidates.InvertedFingerprintsWithOptions(candidateDocuments, candidates.Options{MinShared: minShared, MaxFrequency: maxFrequency, MinLengthRatio: minimumRatio})
	pairs := make([][2]int, 0, len(selected))
	for _, pair := range selected {
		left, leftFound := indices[pair.LeftID]
		right, rightFound := indices[pair.RightID]
		if leftFound && rightFound {
			if left > right {
				left, right = right, left
			}
			pairs = append(pairs, [2]int{left, right})
		}
	}
	sort.Slice(pairs, func(left, right int) bool {
		if pairs[left][0] == pairs[right][0] {
			return pairs[left][1] < pairs[right][1]
		}
		return pairs[left][0] < pairs[right][0]
	})
	return pairs, CandidateSearchStats{Strategy: strategy, AllPairs: allPairs, CandidatePairs: len(pairs)}, nil
}

func positiveInt(values map[string]string, key string, fallback int) (int, error) {
	if values[key] == "" {
		return fallback, nil
	}
	value, err := strconv.Atoi(values[key])
	if err != nil || value < 1 {
		return 0, fmt.Errorf("%s must be a positive integer", key)
	}
	return value, nil
}

func (service *Analysis) CancelAnalysis(_ context.Context, request *analysisv1.CancelAnalysisRequest) (*analysisv1.CancelAnalysisResponse, error) {
	if request.GetRunId() == "" {
		return nil, status.Error(codes.InvalidArgument, "run_id is required")
	}
	service.mu.Lock()
	cancel, active := service.runs[request.GetRunId()]
	current := service.statuses[request.GetRunId()]
	service.mu.Unlock()
	if active {
		cancel()
		return &analysisv1.CancelAnalysisResponse{Accepted: true, Status: analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_RUNNING}, nil
	}
	return &analysisv1.CancelAnalysisResponse{Accepted: false, Status: current}, nil
}

func (service *Analysis) prepareAll(ctx context.Context, adapter language.Adapter, bundles []storage.SourceBundle, representation string) ([]exacthash.SubmissionArtifact, error) {
	prepared := make([]exacthash.SubmissionArtifact, len(bundles))
	semaphore := make(chan struct{}, service.parallelism)
	var wait sync.WaitGroup
	var firstErr error
	var errorMu sync.Mutex
	for index, bundle := range bundles {
		index, bundle := index, bundle
		wait.Add(1)
		go func() {
			defer wait.Done()
			select {
			case semaphore <- struct{}{}:
				defer func() { <-semaphore }()
			case <-ctx.Done():
				errorMu.Lock()
				if firstErr == nil {
					firstErr = ctx.Err()
				}
				errorMu.Unlock()
				return
			}
			cacheKey := strings.Join([]string{
				bundle.Checksum, adapter.ID(), language.ParserVersion,
				language.NormalizationVersion, representation,
			}, ":")
			if cached, found := service.cache.Get(cacheKey); found {
				prepared[index] = cached
				return
			}
			artifact, err := exacthash.Prepare(adapter, bundle, representation)
			if err != nil {
				errorMu.Lock()
				if firstErr == nil {
					firstErr = err
				}
				errorMu.Unlock()
				return
			}
			service.cache.Put(cacheKey, artifact)
			prepared[index] = artifact
		}()
	}
	wait.Wait()
	return prepared, firstErr
}

func (service *Analysis) register(runID string, cancel context.CancelFunc) bool {
	service.mu.Lock()
	defer service.mu.Unlock()
	if _, exists := service.runs[runID]; exists {
		return false
	}
	service.runs[runID] = cancel
	service.statuses[runID] = analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_RUNNING
	return true
}

func (service *Analysis) finish(runID string, terminal analysisv1.AnalysisRunStatus) {
	service.mu.Lock()
	defer service.mu.Unlock()
	delete(service.runs, runID)
	service.statuses[runID] = terminal
}

func (service *Analysis) canceled(emit func(analysisv1.AnalysisStage, uint32, string, string, string) error, terminal *analysisv1.AnalysisRunStatus) error {
	*terminal = analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_CANCELED
	return emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_CANCELED, 0, "Analysis canceled", "", "CANCELED")
}

func (service *Analysis) failed(emit func(analysisv1.AnalysisStage, uint32, string, string, string) error, code string, cause error) error {
	_ = cause
	return emit(analysisv1.AnalysisStage_ANALYSIS_STAGE_FAILED, 0, "Analysis failed", "", code)
}

func algorithmConfiguration(configurations []*analysisv1.AlgorithmConfiguration) (string, string, string, error) {
	if len(configurations) != 1 {
		return "", "", "", errors.New("exactly one algorithm configuration is required per analysis job")
	}
	configuration := configurations[0]
	algorithm, found := mapAlgorithm(configuration.GetId())
	if !found {
		return "", "", "", errors.New("unsupported comparison algorithm")
	}
	representation := configuration.GetParameters()["representation"]
	if representation == "" {
		representation = "compact"
	}
	if representation != "raw" && representation != "compact" && representation != "formatted" && representation != "tokens" && representation != "blind" && representation != "consistent" && representation != "syntax" {
		return "", "", "", errors.New("unsupported normalization representation")
	}
	scope := configuration.GetParameters()["scope"]
	if scope == "" {
		scope = "project"
	}
	if scope != "project" && scope != "file" && scope != "function" {
		return "", "", "", errors.New("unsupported comparison scope")
	}
	return algorithm, representation, scope, nil
}

func mapAlgorithm(value analysisv1.AlgorithmId) (string, bool) {
	switch value {
	case analysisv1.AlgorithmId_ALGORITHM_ID_EXACT_HASH:
		return similarity.ExactHash, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_CHARACTER_NGRAM_JACCARD:
		return similarity.CharacterNgramJaccard, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_TOKEN_NGRAM_JACCARD:
		return similarity.TokenNgramJaccard, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_WINNOWING:
		return similarity.Winnowing, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_GREEDY_STRING_TILING:
		return similarity.GreedyStringTiling, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_LONGEST_COMMON_SUBSEQUENCE:
		return similarity.LCS, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_AST_SUBTREE:
		return similarity.ASTSubtree, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_TREE_EDIT_DISTANCE:
		return similarity.TreeEditDistance, true
	case analysisv1.AlgorithmId_ALGORITHM_ID_LEVENSHTEIN:
		return similarity.Levenshtein, true
	default:
		return "", false
	}
}

func languageID(value analysisv1.ProgrammingLanguage) string {
	switch value {
	case analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_JAVASCRIPT:
		return "javascript"
	case analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_TYPESCRIPT:
		return "typescript"
	case analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_PYTHON:
		return "python"
	case analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_JAVA:
		return "java"
	case analysisv1.ProgrammingLanguage_PROGRAMMING_LANGUAGE_GO:
		return "go"
	default:
		return ""
	}
}
