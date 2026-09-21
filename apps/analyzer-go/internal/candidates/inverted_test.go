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
