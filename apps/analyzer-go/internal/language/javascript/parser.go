package javascript

import (
	"errors"

	treesitter "github.com/tree-sitter/go-tree-sitter"
	javascriptgrammar "github.com/tree-sitter/tree-sitter-javascript/bindings/go"
)

type ParseResult struct {
	SExpression string
	HasError    bool
}

func Parse(code []byte) (ParseResult, error) {
	parser := treesitter.NewParser()
	defer parser.Close()

	if err := parser.SetLanguage(treesitter.NewLanguage(javascriptgrammar.Language())); err != nil {
		return ParseResult{}, err
	}

	tree := parser.Parse(code, nil)
	if tree == nil {
		return ParseResult{}, errors.New("tree-sitter returned no syntax tree")
	}
	defer tree.Close()

	root := tree.RootNode()
	return ParseResult{
		SExpression: root.ToSexp(),
		HasError:    root.HasError(),
	}, nil
}
