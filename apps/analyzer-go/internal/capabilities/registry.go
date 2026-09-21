package capabilities

type Registry struct {
	Languages  []string
	Algorithms []string
}

func DefaultRegistry() Registry {
	return Registry{
		Languages: []string{"javascript", "typescript", "python", "java", "go"},
		Algorithms: []string{
			"exact-hash",
			"character-ngram-jaccard",
			"token-ngram-jaccard",
			"winnowing",
			"greedy-string-tiling",
			"lcs",
			"ast-subtree-vector",
			"tree-edit-distance",
			"levenshtein",
		},
	}
}
