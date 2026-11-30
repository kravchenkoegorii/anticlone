// Command experiment compares fixed research variants on labeled source pairs.
package main

import (
	"encoding/json"
	"fmt"
	"os"
	"runtime"
	"time"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/similarity"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/storage"
)

const defaultExactTreeNodeLimit = 500

type source struct {
	ID       string
	Language string
	Files    []storage.SourceFile
}

type pair struct {
	ID       string
	Left     string
	Right    string
	Label    string
	Mutation string
}

type input struct {
	Sources            []source
	Pairs              []pair
	ExactTreeNodeLimit *int
	Observational      bool
}

type prepared struct {
	document              similarity.Document
	tree                  language.SyntaxNode
	hashes                map[string]struct{}
	language              string
	sequencePreparationNs int64
	treePreparationNs     int64
	hashPreparationNs     int64
}

type result struct {
	CaseID    string   `json:"caseId"`
	Algorithm string   `json:"algorithm"`
	Version   string   `json:"version"`
	Language  string   `json:"language"`
	Label     string   `json:"label"`
	Mutation  string   `json:"mutation,omitempty"`
	Score     *float64 `json:"score,omitempty"`
	CompareNs int64    `json:"compareNs"`
	Truncated bool     `json:"truncated,omitempty"`
	Skipped   bool     `json:"skipped,omitempty"`
}

func prepare(item source, adapter language.Adapter) (prepared, error) {
	start := time.Now()
	doc, err := similarity.Prepare(adapter, storage.SourceBundle{SubmissionKey: item.ID, Files: item.Files}, "tokens")
	if err != nil {
		return prepared{}, err
	}
	sequenceNs := time.Since(start).Nanoseconds()
	start = time.Now()
	root := language.SyntaxNode{Kind: "<project>"}
	for _, file := range item.Files {
		tree, parseErr := adapter.ParseTree(file.Path, file.Content)
		if parseErr != nil {
			return prepared{}, parseErr
		}
		root.Children = append(root.Children, tree)
	}
	treeNs := time.Since(start).Nanoseconds()
	start = time.Now()
	hashes := similarity.SubtreeHashes(root.Children)
	return prepared{doc, root, hashes, item.Language, sequenceNs, treeNs, time.Since(start).Nanoseconds()}, nil
}

type variant struct {
	name      string
	algorithm string
	fullInput bool
}

var variants = []variant{
	{"token-ngram-jaccard", similarity.TokenNgramJaccard, false},
	{"ast-node-ngram-jaccard", similarity.ASTSubtree, false},
	{"ast-subtree-hash-jaccard", "", false},
	{"ast-sequence-edit-distance", similarity.TreeEditDistance, false},
	{"exact-ordered-tree-edit-distance", "", false},
	{"lcs-default", similarity.LCS, false},
	{"lcs-full", similarity.LCS, true},
	{"gst-default", similarity.GreedyStringTiling, false},
	{"gst-full", similarity.GreedyStringTiling, true},
}

var observationalVariants = []variant{
	{"exact-hash", similarity.ExactHash, true},
	{"character-ngram-jaccard", similarity.CharacterNgramJaccard, true},
	{"token-ngram-jaccard", similarity.TokenNgramJaccard, true},
	{"winnowing", similarity.Winnowing, true},
	{"ast-node-ngram-jaccard", similarity.ASTSubtree, true},
	{"ast-subtree-hash-jaccard", "", true},
	{"ast-sequence-edit-distance-full", similarity.TreeEditDistance, true},
	{"exact-ordered-tree-edit-distance", "", true},
	{"lcs-full", similarity.LCS, true},
	{"gst-full", similarity.GreedyStringTiling, true},
	{"levenshtein-full", similarity.Levenshtein, true},
	{"ast-sequence-edit-distance-default", similarity.TreeEditDistance, false},
	{"lcs-default", similarity.LCS, false},
	{"gst-default", similarity.GreedyStringTiling, false},
}

func compare(method variant, left, right prepared, pair pair, exactTreeNodeLimit int, scoreOnly bool) (result, error) {
	row := result{CaseID: pair.ID, Algorithm: method.name, Language: left.language, Label: pair.Label, Mutation: pair.Mutation}
	start := time.Now()
	var score float64
	switch method.name {
	case "ast-subtree-hash-jaccard":
		row.Version = "1.0.0"
		score = similarity.SubtreeJaccard(left.hashes, right.hashes)
	case "exact-ordered-tree-edit-distance":
		row.Version = "zhang-shasha-unit-cost-1.0.0"
		score, row.Skipped = similarity.OrderedTreeSimilarity(left.tree, right.tree, exactTreeNodeLimit)
	default:
		row.Version = similarity.Version(method.algorithm)
		parameters := similarity.DefaultParameters()
		if method.fullInput {
			parameters.LCSMaxTokens = 0
			parameters.GSTMaxTokens = 0
			parameters.TreeEditMaxNodes = 0
			parameters.LevenshteinMaxRunes = 0
		}
		comparator := similarity.CompareWithParameters
		if scoreOnly {
			comparator = similarity.ScoreWithParameters
		}
		comparison, err := comparator(method.algorithm, left.document, right.document, parameters)
		if err != nil {
			return result{}, err
		}
		score, row.Truncated = comparison.Score, comparison.Truncated
	}
	row.CompareNs = time.Since(start).Nanoseconds()
	if !row.Skipped {
		row.Score = &score
	}
	return row, nil
}

func run() error {
	var request input
	if err := json.NewDecoder(os.Stdin).Decode(&request); err != nil {
		return err
	}
	exactTreeNodeLimit := defaultExactTreeNodeLimit
	if request.ExactTreeNodeLimit != nil {
		exactTreeNodeLimit = *request.ExactTreeNodeLimit
	}
	if exactTreeNodeLimit < 0 {
		return fmt.Errorf("exact tree node limit must be non-negative")
	}
	registry := language.Registry()
	sources := make(map[string]prepared)
	timings := make(map[string]map[string]int64)
	for _, item := range request.Sources {
		adapter, ok := registry[item.Language]
		if !ok {
			return fmt.Errorf("unsupported language %q", item.Language)
		}
		representation, err := prepare(item, adapter)
		if err != nil {
			return fmt.Errorf("prepare %s: %w", item.ID, err)
		}
		sources[item.ID] = representation
		timings[item.ID] = map[string]int64{"sequenceNs": representation.sequencePreparationNs, "treeNs": representation.treePreparationNs, "subtreeHashesNs": representation.hashPreparationNs}
	}
	methods := variants
	if request.Observational {
		methods = observationalVariants
	}
	results := make([]result, 0, len(request.Pairs)*len(methods))
	for _, pair := range request.Pairs {
		left, leftOK := sources[pair.Left]
		right, rightOK := sources[pair.Right]
		if !leftOK || !rightOK || left.language != right.language {
			return fmt.Errorf("invalid sources for %s", pair.ID)
		}
		for _, method := range methods {
			row, err := compare(method, left, right, pair, exactTreeNodeLimit, request.Observational)
			if err != nil {
				return fmt.Errorf("compare %s with %s: %w", pair.ID, method.name, err)
			}
			results = append(results, row)
		}
	}
	return json.NewEncoder(os.Stdout).Encode(map[string]any{
		"rawResults": results, "preparationNs": timings, "exactTreeNodeLimit": exactTreeNodeLimit,
		"goVersion": runtime.Version(), "parserVersion": language.ParserVersion,
		"normalizationVersion": language.NormalizationVersion, "defaults": similarity.DefaultParameters(),
	})
}

func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
