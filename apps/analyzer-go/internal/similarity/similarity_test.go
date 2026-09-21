package similarity

import "testing"

func document(key, text string, tokens, syntax []string) Document {
	return Document{
		SubmissionKey: key, Text: text, Tokens: tokens, Syntax: syntax,
		Files: []File{{Path: "main.ts", Text: text, Lines: 3}},
	}
}

func TestAllAlgorithmsAreDeterministicSymmetricAndBounded(t *testing.T) {
	t.Parallel()
	left := document("alice", "function sum(a,b){return a+b}", []string{"function", "sum", "a", "b", "return", "a", "+", "b"}, []string{"program", "function", "parameters", "identifier", "statement", "return_statement"})
	right := document("bob", "function total(x,y){const z=x+y;return z}", []string{"function", "total", "x", "y", "const", "z", "x", "+", "y", "return", "z"}, []string{"program", "function", "parameters", "identifier", "statement", "variable_declaration", "return_statement"})

	for _, algorithm := range Algorithms {
		forward, err := Compare(algorithm, left, right)
		if err != nil {
			t.Fatalf("%s: %v", algorithm, err)
		}
		backward, err := Compare(algorithm, right, left)
		if err != nil {
			t.Fatalf("%s reverse: %v", algorithm, err)
		}
		if forward.Score < 0 || forward.Score > 1 {
			t.Fatalf("%s score = %f, want [0, 1]", algorithm, forward.Score)
		}
		if forward.Score != backward.Score {
			t.Fatalf("%s is not symmetric: %f != %f", algorithm, forward.Score, backward.Score)
		}
		again, err := Compare(algorithm, left, right)
		if err != nil || again.Score != forward.Score {
			t.Fatalf("%s is not deterministic", algorithm)
		}
	}
}

func TestIdenticalDocumentsScoreOneForEveryAlgorithm(t *testing.T) {
	t.Parallel()
	value := document("alice", "const answer = 42", []string{"const", "answer", "=", "42"}, []string{"program", "lexical_declaration", "variable_declarator", "number"})
	copy := value
	copy.SubmissionKey = "bob"
	for _, algorithm := range Algorithms {
		comparison, err := Compare(algorithm, value, copy)
		if err != nil {
			t.Fatalf("%s: %v", algorithm, err)
		}
		if comparison.Score != 1 {
			t.Fatalf("%s score = %f, want 1", algorithm, comparison.Score)
		}
		if len(comparison.Evidence) == 0 {
			t.Fatalf("%s must produce explainable evidence", algorithm)
		}
	}
}

func TestUnsupportedAlgorithmIsRejected(t *testing.T) {
	t.Parallel()
	_, err := Compare("does-not-exist", Document{}, Document{})
	if err == nil {
		t.Fatal("unsupported algorithm must fail")
	}
}
