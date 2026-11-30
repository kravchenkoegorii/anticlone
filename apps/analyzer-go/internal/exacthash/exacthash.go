package exacthash

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"sort"
	"strings"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/storage"
)

const Version = "exact-hash-1.0.0"

type FileArtifact struct {
	Path      string                      `json:"path"`
	Checksum  string                      `json:"checksum"`
	Lines     int                         `json:"lines"`
	HasError  bool                        `json:"hasSyntaxError"`
	Functions []language.FunctionBoundary `json:"functions"`
}

type SubmissionArtifact struct {
	SubmissionKey  string         `json:"submissionKey"`
	BundleChecksum string         `json:"bundleChecksum"`
	Representation string         `json:"representation"`
	NormalizedHash string         `json:"normalizedHash"`
	Files          []FileArtifact `json:"files"`
}

type Evidence struct {
	Kind             string `json:"kind,omitempty"`
	LeftPath         string `json:"leftPath"`
	RightPath        string `json:"rightPath"`
	StartLine        int    `json:"startLine"`
	EndLine          int    `json:"endLine"`
	RightStartLine   int    `json:"rightStartLine,omitempty"`
	RightEndLine     int    `json:"rightEndLine,omitempty"`
	LeftStartOffset  int    `json:"leftStartOffset,omitempty"`
	LeftEndOffset    int    `json:"leftEndOffset,omitempty"`
	RightStartOffset int    `json:"rightStartOffset,omitempty"`
	RightEndOffset   int    `json:"rightEndOffset,omitempty"`
	LeftStartToken   int    `json:"leftStartToken,omitempty"`
	RightStartToken  int    `json:"rightStartToken,omitempty"`
	TokenLength      int    `json:"tokenLength,omitempty"`
}

type Comparison struct {
	LeftSubmissionKey  string     `json:"leftSubmissionKey"`
	RightSubmissionKey string     `json:"rightSubmissionKey"`
	Score              float64    `json:"score"`
	Truncated          bool       `json:"truncated,omitempty"`
	Evidence           []Evidence `json:"evidence"`
}

func Prepare(
	adapter language.Adapter,
	bundle storage.SourceBundle,
	representation string,
) (SubmissionArtifact, error) {
	if representation == "" {
		representation = "compact"
	}
	files := append([]storage.SourceFile(nil), bundle.Files...)
	sort.Slice(files, func(left, right int) bool { return files[left].Path < files[right].Path })
	var normalized strings.Builder
	artifacts := make([]FileArtifact, 0, len(files))
	for _, file := range files {
		if !adapter.Accepts(file.Path) {
			return SubmissionArtifact{}, errors.New("source bundle contains a cross-language file")
		}
		parsed, err := adapter.Parse(file.Path, file.Content)
		if err != nil {
			return SubmissionArtifact{}, err
		}
		value, err := adapter.Normalize(file.Path, file.Content, representation)
		if err != nil {
			return SubmissionArtifact{}, err
		}
		normalized.WriteString(file.Path)
		normalized.WriteByte(0)
		normalized.WriteString(value)
		normalized.WriteByte(0)
		artifacts = append(artifacts, FileArtifact{
			Path: file.Path, Checksum: file.Checksum,
			Lines: lineCount(file.Content), HasError: parsed.HasError, Functions: parsed.Functions,
		})
	}
	digest := sha256.Sum256([]byte(normalized.String()))
	return SubmissionArtifact{
		SubmissionKey:  bundle.SubmissionKey,
		BundleChecksum: bundle.Checksum,
		Representation: representation,
		NormalizedHash: hex.EncodeToString(digest[:]),
		Files:          artifacts,
	}, nil
}

func Compare(left, right SubmissionArtifact) Comparison {
	comparison := Comparison{
		LeftSubmissionKey: left.SubmissionKey, RightSubmissionKey: right.SubmissionKey,
		Score: 0, Evidence: []Evidence{},
	}
	if left.NormalizedHash != right.NormalizedHash {
		return comparison
	}
	comparison.Score = 1
	for _, leftFile := range left.Files {
		for _, rightFile := range right.Files {
			if leftFile.Checksum == rightFile.Checksum && leftFile.Lines > 0 && rightFile.Lines > 0 {
				comparison.Evidence = append(comparison.Evidence, Evidence{
					Kind: "shared-source-lines", LeftPath: leftFile.Path, RightPath: rightFile.Path,
					StartLine: 1, EndLine: min(leftFile.Lines, rightFile.Lines),
					RightStartLine: 1, RightEndLine: min(leftFile.Lines, rightFile.Lines),
				})
			}
		}
	}
	return comparison
}

func lineCount(content []byte) int {
	if len(content) == 0 {
		return 0
	}
	return strings.Count(string(content), "\n") + 1
}
