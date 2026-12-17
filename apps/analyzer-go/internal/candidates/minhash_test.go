package candidates

import (
	"fmt"
	"testing"
)

func TestMinHashLSHFindsRelatedDocumentsDeterministically(t *testing.T) {
	left := tokens("shared", 40)
	right := append([]string(nil), left...)
	right[len(right)-1] = "changed"
	documents := []Document{
		{ID: "a", Tokens: left},
		{ID: "b", Tokens: right},
		{ID: "c", Tokens: []string{"alpha", "beta", "gamma", "delta", "epsilon", "zeta", "eta"}},
	}
	first := MinHashLSH(documents, 64, 8, 1)
	second := MinHashLSH(documents, 64, 8, 1)
	if len(first) != 1 || first[0].LeftID != "a" || first[0].RightID != "b" {
		t.Fatalf("unexpected candidates: %#v", first)
	}
	if len(second) != len(first) || second[0] != first[0] {
		t.Fatalf("candidate selection must be deterministic: %#v != %#v", first, second)
	}
}

func tokens(prefix string, count int) []string {
	result := make([]string, count)
	for index := range result {
		result[index] = fmt.Sprintf("%s-%d", prefix, index)
	}
	return result
}
