package language

import (
	"errors"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"unsafe"

	treesitter "github.com/tree-sitter/go-tree-sitter"
	golanggrammar "github.com/tree-sitter/tree-sitter-go/bindings/go"
	javagrammar "github.com/tree-sitter/tree-sitter-java/bindings/go"
	javascriptgrammar "github.com/tree-sitter/tree-sitter-javascript/bindings/go"
	pythongrammar "github.com/tree-sitter/tree-sitter-python/bindings/go"
	typescriptgrammar "github.com/tree-sitter/tree-sitter-typescript/bindings/go"
)

const (
	ParserVersion        = "tree-sitter-adapters-2026-09-21.1"
	NormalizationVersion = "normalization-2026-09-22.2"
)

type FunctionBoundary struct {
	Kind        string `json:"kind"`
	StartLine   uint   `json:"startLine"`
	StartColumn uint   `json:"startColumn"`
	EndLine     uint   `json:"endLine"`
	EndColumn   uint   `json:"endColumn"`
}

type ParseResult struct {
	SExpression string             `json:"sExpression"`
	HasError    bool               `json:"hasError"`
	Functions   []FunctionBoundary `json:"functions"`
}

type Adapter interface {
	ID() string
	Extensions() []string
	Accepts(path string) bool
	Parse(path string, source []byte) (ParseResult, error)
	Normalize(path string, source []byte, representation string) (string, error)
}

type treeSitterAdapter struct {
	id         string
	extensions []string
	grammar    func(path string) unsafe.Pointer
}

func Registry() map[string]Adapter {
	return map[string]Adapter{
		"javascript": newAdapter("javascript", []string{".js", ".jsx", ".mjs", ".cjs"}, func(string) unsafe.Pointer {
			return javascriptgrammar.Language()
		}),
		"typescript": newAdapter("typescript", []string{".ts", ".tsx", ".mts", ".cts"}, func(path string) unsafe.Pointer {
			if strings.EqualFold(filepath.Ext(path), ".tsx") {
				return typescriptgrammar.LanguageTSX()
			}
			return typescriptgrammar.LanguageTypescript()
		}),
		"python": newAdapter("python", []string{".py"}, func(string) unsafe.Pointer {
			return pythongrammar.Language()
		}),
		"java": newAdapter("java", []string{".java"}, func(string) unsafe.Pointer {
			return javagrammar.Language()
		}),
		"go": newAdapter("go", []string{".go"}, func(string) unsafe.Pointer {
			return golanggrammar.Language()
		}),
	}
}

func newAdapter(id string, extensions []string, grammar func(string) unsafe.Pointer) Adapter {
	return &treeSitterAdapter{id: id, extensions: extensions, grammar: grammar}
}

func (adapter *treeSitterAdapter) ID() string {
	return adapter.id
}

func (adapter *treeSitterAdapter) Extensions() []string {
	return slices.Clone(adapter.extensions)
}

func (adapter *treeSitterAdapter) Accepts(path string) bool {
	return slices.Contains(adapter.extensions, strings.ToLower(filepath.Ext(path)))
}

func (adapter *treeSitterAdapter) Parse(path string, source []byte) (ParseResult, error) {
	if !adapter.Accepts(path) {
		return ParseResult{}, errors.New("file extension does not match the language adapter")
	}
	parser := treesitter.NewParser()
	defer parser.Close()
	if err := parser.SetLanguage(treesitter.NewLanguage(adapter.grammar(path))); err != nil {
		return ParseResult{}, err
	}
	tree := parser.Parse(source, nil)
	if tree == nil {
		return ParseResult{}, errors.New("tree-sitter returned no syntax tree")
	}
	defer tree.Close()
	root := tree.RootNode()
	return ParseResult{
		SExpression: root.ToSexp(),
		HasError:    root.HasError(),
		Functions:   functionBoundaries(root),
	}, nil
}

func (adapter *treeSitterAdapter) Normalize(
	path string,
	source []byte,
	representation string,
) (string, error) {
	text := strings.ReplaceAll(string(source), "\r\n", "\n")
	text = strings.ReplaceAll(text, "\r", "\n")
	withoutComments := stripComments(text, adapter.id)
	switch representation {
	case "", "compact", "formatted":
		return strings.Join(strings.Fields(withoutComments), " "), nil
	case "raw":
		lines := strings.Split(text, "\n")
		for index := range lines {
			lines[index] = strings.TrimRight(lines[index], " \t")
		}
		return strings.TrimSpace(strings.Join(lines, "\n")), nil
	case "tokens":
		return strings.Join(tokenPattern.FindAllString(withoutComments, -1), " "), nil
	case "blind":
		return strings.Join(normalizeTokens(tokenPattern.FindAllString(withoutComments, -1), false), " "), nil
	case "consistent":
		return strings.Join(normalizeTokens(tokenPattern.FindAllString(withoutComments, -1), true), " "), nil
	case "syntax":
		parsed, err := adapter.Parse(path, source)
		if err != nil {
			return "", err
		}
		return strings.Join(syntaxKindPattern.FindAllString(parsed.SExpression, -1), " "), nil
	default:
		return "", errors.New("unsupported normalization representation")
	}
}

var tokenPattern = regexp.MustCompile(`(?m)[\p{L}_$][\p{L}\p{N}_$]*|\d+(?:\.\d+)?|==?=?|!=?=?|=>|<=|>=|&&|\|\||\S`)
var identifierPattern = regexp.MustCompile(`^[\p{L}_$][\p{L}\p{N}_$]*$`)
var numberPattern = regexp.MustCompile(`^\d+(?:\.\d+)?$`)
var syntaxKindPattern = regexp.MustCompile(`\([A-Za-z_]+`)

var keywords = map[string]struct{}{"as": {}, "break": {}, "case": {}, "catch": {}, "class": {}, "const": {}, "continue": {}, "def": {}, "else": {}, "export": {}, "extends": {}, "false": {}, "final": {}, "for": {}, "func": {}, "function": {}, "if": {}, "import": {}, "in": {}, "interface": {}, "let": {}, "new": {}, "nil": {}, "null": {}, "package": {}, "private": {}, "public": {}, "return": {}, "static": {}, "struct": {}, "switch": {}, "this": {}, "throw": {}, "true": {}, "try": {}, "type": {}, "var": {}, "void": {}, "while": {}}

func normalizeTokens(tokens []string, consistent bool) []string {
	result := make([]string, 0, len(tokens))
	identifiers := make(map[string]int)
	nextIdentifier := 1
	for _, token := range tokens {
		if numberPattern.MatchString(token) {
			result = append(result, "NUMBER")
			continue
		}
		if !identifierPattern.MatchString(token) {
			result = append(result, token)
			continue
		}
		if _, keyword := keywords[token]; keyword {
			result = append(result, token)
			continue
		}
		if !consistent {
			result = append(result, "ID")
			continue
		}
		index, found := identifiers[token]
		if !found {
			index, identifiers[token] = nextIdentifier, nextIdentifier
			nextIdentifier++
		}
		result = append(result, "ID_"+strconv.Itoa(index))
	}
	return result
}

func stripComments(text, language string) string {
	var result strings.Builder
	for index := 0; index < len(text); {
		if text[index] == '"' || text[index] == '\'' || text[index] == '`' {
			quote := text[index]
			result.WriteByte(text[index])
			index++
			for index < len(text) {
				result.WriteByte(text[index])
				if text[index] == '\\' && index+1 < len(text) {
					index++
					result.WriteByte(text[index])
				} else if text[index] == quote {
					index++
					break
				}
				index++
			}
			continue
		}
		if index+1 < len(text) && text[index:index+2] == "//" {
			for index < len(text) && text[index] != '\n' {
				index++
			}
			continue
		}
		if index+1 < len(text) && text[index:index+2] == "/*" {
			index += 2
			for index+1 < len(text) && text[index:index+2] != "*/" {
				index++
			}
			if index+1 < len(text) {
				index += 2
			}
			continue
		}
		if language == "python" && text[index] == '#' {
			for index < len(text) && text[index] != '\n' {
				index++
			}
			continue
		}
		result.WriteByte(text[index])
		index++
	}
	return result.String()
}

func functionBoundaries(root *treesitter.Node) []FunctionBoundary {
	boundaries := make([]FunctionBoundary, 0)
	var walk func(*treesitter.Node)
	walk = func(node *treesitter.Node) {
		kind := node.Kind()
		if strings.Contains(kind, "function") || strings.Contains(kind, "method") || kind == "constructor_declaration" {
			start := node.StartPosition()
			end := node.EndPosition()
			boundaries = append(boundaries, FunctionBoundary{
				Kind: kind, StartLine: start.Row + 1, StartColumn: start.Column + 1,
				EndLine: end.Row + 1, EndColumn: end.Column + 1,
			})
		}
		for index := uint(0); index < node.NamedChildCount(); index++ {
			if child := node.NamedChild(index); child != nil {
				walk(child)
			}
		}
	}
	walk(root)
	return boundaries
}
