package candidates

import "testing"

func TestAllPairsIsStableAndComplete(t *testing.T) {
	pairs := AllPairs([]Document{{ID: "c"}, {ID: "a"}, {ID: "b"}})
	if len(pairs) != 3 || pairs[0].LeftID != "a" || pairs[0].RightID != "b" {
		t.Fatalf("pairs = %#v", pairs)
	}
}

func TestInvertedFingerprintsFindsSharedCodeAndExcludesBoilerplate(t *testing.T) {
	documents := []Document{
		{ID: "alice", Tokens: []string{"a", "b", "c", "d", "e", "shared", "one"}},
		{ID: "bob", Tokens: []string{"a", "b", "c", "d", "e", "shared", "two"}},
		{ID: "template", Tokens: []string{"a", "b", "c", "d", "e", "shared", "three"}},
	}
	candidates := InvertedFingerprints(documents, 1, 2)
	if len(candidates) != 0 {
		t.Fatalf("boilerplate must be excluded, got %#v", candidates)
	}
	candidates = InvertedFingerprints(documents[:2], 1, 2)
	if len(candidates) != 1 || candidates[0].LeftID != "alice" || candidates[0].RightID != "bob" {
		t.Fatalf("candidates = %#v", candidates)
	}
	if recall := Recall(candidates, []Pair{{LeftID: "alice", RightID: "bob"}}); recall != 1 {
		t.Fatalf("recall = %f", recall)
	}
}

func TestCandidateLengthFilterAndRecallAreIndependent(t *testing.T) {
	shared := []string{"shared", "shared", "shared", "shared", "shared", "shared", "shared", "shared"}
	documents := []Document{
		{ID: "full-copy", Tokens: shared},
		{ID: "similar-copy", Tokens: append(append([]string(nil), shared...), "extra")},
		{ID: "large-project", Tokens: append(append([]string(nil), shared...), make([]string, 50)...)},
	}
	candidates := InvertedFingerprintsWithOptions(documents, Options{MinShared: 1, MaxFrequency: 3, MinLengthRatio: 0.5})
	if len(candidates) != 1 || candidates[0].LeftID != "full-copy" || candidates[0].RightID != "similar-copy" {
		t.Fatalf("length-filtered candidates = %#v", candidates)
	}
	relevant := []Pair{{LeftID: "full-copy", RightID: "similar-copy"}, {LeftID: "full-copy", RightID: "large-project"}}
	if recall := Recall(candidates, relevant); recall != 0.5 {
		t.Fatalf("candidate recall = %f, want 0.5", recall)
	}
}

func TestStarterTemplateDoesNotCreateCandidatePairs(t *testing.T) {
	template := []string{"package", "main", "func", "main", "read", "input", "write", "output"}
	documents := []Document{
		{ID: "alice", Tokens: append(append([]string(nil), template...), "alice", "solution")},
		{ID: "bob", Tokens: append(append([]string(nil), template...), "bob", "solution")},
		{ID: "carol", Tokens: append(append([]string(nil), template...), "carol", "solution")},
	}
	if candidates := InvertedFingerprintsWithOptions(documents, Options{MinShared: 1, MaxFrequency: 2, MinLengthRatio: 0.5}); len(candidates) != 0 {
		t.Fatalf("starter template produced candidates: %#v", candidates)
	}
}
