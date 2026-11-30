package similarity

import (
	"fmt"
	"strings"
	"testing"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/storage"
)

func document(key, text string, tokens, syntax []string) Document {
	return Document{
		SubmissionKey: key, Text: text, Tokens: tokens, Syntax: syntax,
		Files: []File{{Path: "main.ts", Source: text, Text: text, Lines: 3}},
	}
}

func TestEmptyDocumentsStayBoundedForEveryAlgorithm(t *testing.T) {
	t.Parallel()
	left := document("alice", "", nil, nil)
	right := document("bob", "", nil, nil)
	for _, algorithm := range Algorithms {
		comparison, err := Compare(algorithm, left, right)
		if err != nil || comparison.Score < 0 || comparison.Score > 1 {
			t.Fatalf("%s empty comparison = %#v, %v", algorithm, comparison, err)
		}
	}
}

func TestLargeInputsRespectAlgorithmLimits(t *testing.T) {
	t.Parallel()
	leftTokens, rightTokens := make([]string, 10_000), make([]string, 10_000)
	for index := range leftTokens {
		leftTokens[index] = fmt.Sprintf("left-%d", index)
		rightTokens[index] = fmt.Sprintf("right-%d", index)
	}
	parameters := DefaultParameters()
	parameters.LCSMaxTokens = 100
	parameters.TreeEditMaxNodes = 100
	parameters.LevenshteinMaxRunes = 100
	left := document("alice", strings.Join(leftTokens, " "), leftTokens, leftTokens)
	right := document("bob", strings.Join(rightTokens, " "), rightTokens, rightTokens)
	for _, algorithm := range []string{LCS, TreeEditDistance, Levenshtein} {
		comparison, err := CompareWithParameters(algorithm, left, right, parameters)
		if err != nil || comparison.Score < 0 || comparison.Score > 1 {
			t.Fatalf("%s large comparison = %#v, %v", algorithm, comparison, err)
		}
	}
}

func TestInvalidSyntaxIsRetainedButMixedLanguageBundleIsRejected(t *testing.T) {
	t.Parallel()
	adapter := language.Registry()["typescript"]
	invalid := storage.SourceBundle{SubmissionKey: "invalid", Files: []storage.SourceFile{{Path: "main.ts", Content: []byte("function broken( {")}}}
	if _, err := Prepare(adapter, invalid, "tokens"); err != nil {
		t.Fatalf("syntax errors should remain analyzable: %v", err)
	}
	mixed := storage.SourceBundle{SubmissionKey: "mixed", Files: []storage.SourceFile{
		{Path: "main.ts", Content: []byte("export const value = 1")},
		{Path: "helper.py", Content: []byte("value = 1")},
	}}
	if _, err := Prepare(adapter, mixed, "tokens"); err == nil {
		t.Fatal("cross-language file must be rejected by the selected adapter")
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

func TestVersionedParametersCanBeOverridden(t *testing.T) {
	t.Parallel()
	parameters, err := ParametersFromMap(map[string]string{"tokenNgramSize": "2", "scope": "project"})
	if err != nil || parameters.TokenNgramSize != 2 || parameters.LCSMaxTokens != 600 {
		t.Fatalf("parameters = %#v, %v", parameters, err)
	}
	left := document("alice", "", []string{"a", "b", "c"}, nil)
	right := document("bob", "", []string{"a", "b", "x"}, nil)
	comparison, err := CompareWithParameters(TokenNgramJaccard, left, right, parameters)
	if err != nil || comparison.Score != 1.0/3.0 {
		t.Fatalf("comparison = %#v, %v", comparison, err)
	}
	if Version(TokenNgramJaccard) != "token-ngram-jaccard-1.1.0" {
		t.Fatalf("unexpected algorithm version %q", Version(TokenNgramJaccard))
	}
}

func TestInvalidParameterIsRejected(t *testing.T) {
	t.Parallel()
	if _, err := ParametersFromMap(map[string]string{"minimumTileLength": "0"}); err == nil {
		t.Fatal("zero minimum tile length must be rejected")
	}
}

func TestLevenshteinBaselineDetectsSmallTextEdit(t *testing.T) {
	t.Parallel()
	left := document("alice", "return total + tax", nil, nil)
	right := document("bob", "return total - tax", nil, nil)
	comparison, err := Compare(Levenshtein, left, right)
	if err != nil || comparison.Score <= 0.9 || comparison.Score >= 1 {
		t.Fatalf("comparison = %#v, %v", comparison, err)
	}
}

func TestFileScopeIgnoresUnrelatedFiles(t *testing.T) {
	t.Parallel()
	left := Document{SubmissionKey: "alice", Files: []File{{Path: "same.ts", Source: "const answer = 42", Text: "const answer = 42", Lines: 1}, {Path: "only-left.ts", Text: "left", Lines: 1}}}
	right := Document{SubmissionKey: "bob", Files: []File{{Path: "same.ts", Source: "const answer = 42", Text: "const answer = 42", Lines: 1}, {Path: "only-right.ts", Text: "right", Lines: 1}}}
	comparison, err := CompareScoped(ExactHash, left, right, "file")
	if err != nil || comparison.Score != 1 || len(comparison.Evidence) != 1 {
		t.Fatalf("file scope = %#v, %v", comparison, err)
	}
}

func TestEvidenceKeepsIndependentLineCoordinates(t *testing.T) {
	t.Parallel()
	left := Document{SubmissionKey: "alice", Files: []File{{Path: "main.ts", Source: "first\nshared\nlast", Lines: 3}}}
	right := Document{SubmissionKey: "bob", Files: []File{{Path: "main.ts", Source: "header\nextra\nshared\nfooter", Lines: 4}}}
	comparison, err := Compare(CharacterNgramJaccard, left, right)
	if err != nil || len(comparison.Evidence) != 1 {
		t.Fatalf("comparison = %#v, %v", comparison, err)
	}
	evidence := comparison.Evidence[0]
	if evidence.StartLine != 2 || evidence.EndLine != 2 || evidence.RightStartLine != 3 || evidence.RightEndLine != 3 {
		t.Fatalf("evidence = %#v", evidence)
	}
	if evidence.LeftStartOffset != 6 || evidence.RightStartOffset != 13 || evidence.Kind != "shared-source-lines" {
		t.Fatalf("offset evidence = %#v", evidence)
	}
}

func TestGreedyStringTilingReturnsExactTokenCoordinates(t *testing.T) {
	t.Parallel()
	prepareTest := func(key, path, code string) Document {
		document, err := Prepare(language.Registry()["typescript"], storage.SourceBundle{
			SubmissionKey: key,
			Files: []storage.SourceFile{
				{Path: "a.ts", Content: []byte(key)},
				{Path: path, Content: []byte(code)},
			},
		}, "tokens")
		if err != nil {
			t.Fatal(err)
		}
		return document
	}
	left := prepareTest("alice", "left.ts", "// comment\r\nprefix\r\na b\r\nc d suffix")
	right := prepareTest("bob", "right.ts", "other\n/* two\nlines */\na b\nc d ending")
	comparison, err := Compare(GreedyStringTiling, left, right)
	if err != nil || len(comparison.Evidence) != 1 {
		t.Fatalf("comparison = %#v, %v", comparison, err)
	}
	evidence := comparison.Evidence[0]
	if evidence.LeftStartToken != 2 || evidence.RightStartToken != 2 || evidence.TokenLength != 4 ||
		evidence.LeftPath != "left.ts" || evidence.RightPath != "right.ts" ||
		evidence.StartLine != 3 || evidence.EndLine != 4 || evidence.RightStartLine != 4 || evidence.RightEndLine != 5 {
		t.Fatalf("tile evidence = %#v", evidence)
	}
}

func TestFunctionScopeMatchesMovedFunctionAndOffsetsEvidence(t *testing.T) {
	t.Parallel()
	leftFunction := Function{Source: "return value", Text: "return value", Tokens: []string{"return", "value"}, Syntax: []string{"function", "return_statement"}, StartLine: 5, EndLine: 6}
	rightFunction := Function{Source: "return value", Text: "return value", Tokens: []string{"return", "value"}, Syntax: []string{"function", "return_statement"}, StartLine: 12, EndLine: 13}
	left := Document{SubmissionKey: "alice", Files: []File{{Path: "a.ts", Functions: []Function{leftFunction}}}}
	right := Document{SubmissionKey: "bob", Files: []File{{Path: "b.ts", Functions: []Function{rightFunction}}}}
	comparison, err := CompareScoped(ExactHash, left, right, "function")
	if err != nil || comparison.Score != 1 || len(comparison.Evidence) != 1 {
		t.Fatalf("function scope = %#v, %v", comparison, err)
	}
	if comparison.Evidence[0].StartLine != 5 || comparison.Evidence[0].RightStartLine != 12 {
		t.Fatalf("evidence = %#v", comparison.Evidence[0])
	}
}

func TestGoldenCloneFixtures(t *testing.T) {
	t.Parallel()
	adapter := language.Registry()["typescript"]
	prepare := func(key, source string) Document {
		document, err := Prepare(adapter, storage.SourceBundle{
			SubmissionKey: key,
			Files:         []storage.SourceFile{{Path: "main.ts", Content: []byte(source)}},
		}, "tokens")
		if err != nil {
			t.Fatalf("prepare %s: %v", key, err)
		}
		return document
	}
	typeOneLeft := prepare("type-1-left", "const sum=(a:number,b:number)=>a+b;\n")
	typeOneRight := prepare("type-1-right", "const sum = ( a : number, b : number ) => a + b;\n")
	exact, err := Compare(ExactHash, typeOneLeft, typeOneRight)
	if err != nil || exact.Score != 1 {
		t.Fatalf("type 1 exact score = %#v, %v", exact, err)
	}

	typeTwoLeft := prepare("type-2-left", "const sum=(a:number,b:number)=>a+b;\n")
	typeTwoRight := prepare("type-2-right", "const total=(x:number,y:number)=>x+y;\n")
	ast, err := Compare(ASTSubtree, typeTwoLeft, typeTwoRight)
	if err != nil || ast.Score < 0.8 {
		t.Fatalf("type 2 AST score = %#v, %v", ast, err)
	}

	typeThreeLeft := prepare("type-3-left", "const sum=(a:number,b:number)=>a+b;\nconsole.log(sum(1,2));\n")
	typeThreeRight := prepare("type-3-right", "const sum=(a:number,b:number)=>{const value=a+b;return value};\nconsole.log(sum(1,2));\n")
	lcs, err := Compare(LCS, typeThreeLeft, typeThreeRight)
	if err != nil || lcs.Score <= 0 || lcs.Score >= 1 {
		t.Fatalf("type 3 LCS score = %#v, %v", lcs, err)
	}
}
