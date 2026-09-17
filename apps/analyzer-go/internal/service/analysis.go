package service

import (
	"context"

	analysisv1 "github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/gen/antiplagiarism/analysis/v1"
)

const AnalyzerVersion = "0.1.0"

type Analysis struct {
	analysisv1.UnimplementedAnalysisServiceServer
}

func NewAnalysis() *Analysis {
	return &Analysis{}
}

func (service *Analysis) GetCapabilities(
	context.Context,
	*analysisv1.GetCapabilitiesRequest,
) (*analysisv1.GetCapabilitiesResponse, error) {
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
		},
		AnalyzerVersion: AnalyzerVersion,
	}, nil
}

func (service *Analysis) CancelAnalysis(
	context.Context,
	*analysisv1.CancelAnalysisRequest,
) (*analysisv1.CancelAnalysisResponse, error) {
	return &analysisv1.CancelAnalysisResponse{
		Accepted: false,
		Status:   analysisv1.AnalysisRunStatus_ANALYSIS_RUN_STATUS_UNSPECIFIED,
	}, nil
}
