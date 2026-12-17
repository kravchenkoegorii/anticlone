package javascript

import (
	"strings"
	"testing"
)

func TestParseProducesJavaScriptSyntaxTree(t *testing.T) {
	t.Parallel()

	result, err := Parse([]byte("function sum(a, b) { return a + b; }"))
	if err != nil {
		t.Fatalf("parse JavaScript: %v", err)
	}
	if result.HasError {
		t.Fatal("expected syntax tree without errors")
	}
	if !strings.Contains(result.SExpression, "function_declaration") {
		t.Fatalf("syntax tree does not contain function_declaration: %s", result.SExpression)
	}
}
