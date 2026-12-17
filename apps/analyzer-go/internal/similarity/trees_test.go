package similarity

import (
	"strconv"
	"testing"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
)

func TestStructuralComparisonsDistinguishSameSequenceWithDifferentNesting(t *testing.T) {
	t.Parallel()
	leaf := language.SyntaxNode{Kind: "b"}
	branch := language.SyntaxNode{Kind: "a", Children: []language.SyntaxNode{leaf}}
	nested := language.SyntaxNode{Kind: "root", Children: []language.SyntaxNode{branch}}
	flat := language.SyntaxNode{Kind: "root", Children: []language.SyntaxNode{{Kind: "a"}, leaf}}

	if score := SubtreeJaccard(SubtreeHashes([]language.SyntaxNode{nested}), SubtreeHashes([]language.SyntaxNode{flat})); score != 0.2 {
		t.Fatalf("subtree similarity = %v, want 0.2", score)
	}
	if score, skipped := OrderedTreeSimilarity(nested, flat, 0); skipped || score != 1-float64(2)/3 {
		t.Fatalf("exact tree similarity = %v, skipped = %v", score, skipped)
	}
	if score, skipped := OrderedTreeSimilarity(nested, nested, 3); skipped || score != 1 {
		t.Fatalf("identical trees: similarity = %v, skipped = %v", score, skipped)
	}
	if _, skipped := OrderedTreeSimilarity(nested, flat, 2); !skipped {
		t.Fatal("tree exceeding node budget was compared")
	}
}

func TestZeroComparisonLimitUsesFullInput(t *testing.T) {
	t.Parallel()
	left := Document{Text: "abcdefgh", Tokens: []string{"a", "b", "c", "d", "e"}, Syntax: []string{"a", "b"}}
	right := Document{Text: "abcdxxxx", Tokens: []string{"a", "b", "c", "d", "x"}, Syntax: []string{"a", "x"}}
	for _, test := range []struct {
		algorithm, setting string
		limit              string
	}{
		{LCS, "lcsMaxTokens", "4"},
		{GreedyStringTiling, "gstMaxTokens", "4"},
		{TreeEditDistance, "treeEditMaxNodes", "1"},
		{Levenshtein, "levenshteinMaxRunes", "4"},
	} {
		capped, err := ParametersFromMap(map[string]string{test.setting: test.limit})
		if err != nil {
			t.Fatal(err)
		}
		full, err := ParametersFromMap(map[string]string{test.setting: "0"})
		if err != nil {
			t.Fatal(err)
		}
		prefix, err := CompareWithParameters(test.algorithm, left, right, capped)
		if err != nil {
			t.Fatal(err)
		}
		complete, err := CompareWithParameters(test.algorithm, left, right, full)
		if err != nil {
			t.Fatal(err)
		}
		if !prefix.Truncated || complete.Truncated || prefix.Score != 1 || complete.Score >= prefix.Score {
			t.Errorf("%s: capped = %+v, full = %+v", test.algorithm, prefix, complete)
		}
	}
}

// BenchmarkTokenLimits uses identical 1,200-token prefixes followed by
// different 400-token tails, so both default limits affect the reported score.
func BenchmarkTokenLimits(b *testing.B) {
	left := Document{Tokens: make([]string, 1_600)}
	right := Document{Tokens: make([]string, len(left.Tokens))}
	for index := range left.Tokens {
		left.Tokens[index] = strconv.Itoa(index)
		right.Tokens[index] = left.Tokens[index]
		if index >= 1_200 {
			right.Tokens[index] = "right-" + right.Tokens[index]
		}
	}
	for _, algorithm := range []string{LCS, GreedyStringTiling} {
		for _, mode := range []string{"prefix", "full"} {
			b.Run(algorithm+"/"+mode, func(b *testing.B) {
				parameters := DefaultParameters()
				expectTruncated, expectedScore := true, 1.0
				if mode == "full" {
					parameters.LCSMaxTokens = 0
					parameters.GSTMaxTokens = 0
					expectTruncated, expectedScore = false, 0.75
				}
				for b.Loop() {
					comparison, err := CompareWithParameters(algorithm, left, right, parameters)
					if err != nil || comparison.Truncated != expectTruncated || comparison.Score != expectedScore {
						b.Fatalf("unexpected result: %+v (%v)", comparison, err)
					}
				}
			})
		}
	}
}

func TestSyntaxBudgetInFileScopeUsesOnlyMatchingFile(t *testing.T) {
	t.Parallel()
	left := Document{
		Syntax: []string{"module", "extra", "extra"},
		Files:  []File{{Path: "common.ts", Text: "const same = true", Syntax: []string{"module"}}},
	}
	right := Document{
		Syntax: []string{"module"},
		Files:  []File{{Path: "common.ts", Text: "const same = true", Syntax: []string{"module"}}},
	}
	parameters := DefaultParameters()
	parameters.TreeEditMaxNodes = 1
	comparison, err := CompareScopedWithParameters(TreeEditDistance, left, right, "file", parameters)
	if err != nil || comparison.Score != 1 || comparison.Truncated {
		t.Fatalf("file comparison = %+v, %v", comparison, err)
	}
}
