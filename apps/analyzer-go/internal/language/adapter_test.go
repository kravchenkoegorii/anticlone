package language

import "testing"

func TestAllLanguageAdaptersParseValidSource(t *testing.T) {
	t.Parallel()

	tests := []struct {
		language string
		path     string
		source   string
	}{
		{"javascript", "main.js", "function sum(a, b) { return a + b; }"},
		{"typescript", "main.ts", "function sum(a: number, b: number): number { return a + b; }"},
		{"typescript", "view.tsx", "export const View = () => <main>Hello</main>;"},
		{"python", "main.py", "def sum_values(a, b):\n    return a + b\n"},
		{"java", "Main.java", "class Main { static int sum(int a, int b) { return a + b; } }"},
		{"go", "main.go", "package main\nfunc sum(a, b int) int { return a + b }\n"},
	}
	registry := Registry()
	for _, test := range tests {
		t.Run(test.language+test.path, func(t *testing.T) {
			adapter := registry[test.language]
			result, err := adapter.Parse(test.path, []byte(test.source))
			if err != nil {
				t.Fatalf("parse %s: %v", test.language, err)
			}
			if result.HasError {
				t.Fatalf("valid %s source produced a syntax error: %s", test.language, result.SExpression)
			}
			if len(result.Functions) == 0 {
				t.Fatalf("expected a function boundary for %s", test.language)
			}
		})
	}
}

func TestNormalizeSupportsVersionedRepresentations(t *testing.T) {
	t.Parallel()
	adapter := Registry()["typescript"]
	source := []byte("const  value = 1;\r\n")
	compact, err := adapter.Normalize("main.ts", source, "compact")
	if err != nil {
		t.Fatal(err)
	}
	if compact != "const value = 1;" {
		t.Fatalf("compact normalization = %q", compact)
	}
	tokens, err := adapter.Normalize("main.ts", source, "tokens")
	if err != nil {
		t.Fatal(err)
	}
	if tokens != "const value = 1 ;" {
		t.Fatalf("token normalization = %q", tokens)
	}
}

func TestNormalizeRemovesCommentsAndPreservesIdentifierRelationships(t *testing.T) {
	t.Parallel()
	adapter := Registry()["typescript"]
	source := []byte("// visible comment\nconst total = 17; /* remove */ return total;\n")
	formatted, err := adapter.Normalize("main.ts", source, "formatted")
	if err != nil || formatted != "const total = 17; return total;" {
		t.Fatalf("formatted = %q, %v", formatted, err)
	}
	blind, err := adapter.Normalize("main.ts", source, "blind")
	if err != nil || blind != "const ID = NUMBER ; return ID ;" {
		t.Fatalf("blind = %q, %v", blind, err)
	}
	consistent, err := adapter.Normalize("main.ts", source, "consistent")
	if err != nil || consistent != "const ID_1 = NUMBER ; return ID_1 ;" {
		t.Fatalf("consistent = %q, %v", consistent, err)
	}
	syntax, err := adapter.Normalize("main.ts", source, "syntax")
	if err != nil || syntax == "" {
		t.Fatalf("syntax = %q, %v", syntax, err)
	}
}
