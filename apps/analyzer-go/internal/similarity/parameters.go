package similarity

import (
	"fmt"
	"strconv"
)

// ParametersFromMap applies persisted string overrides to versioned defaults.
// Unknown keys are ignored because the same map also carries pipeline options.
func ParametersFromMap(values map[string]string) (Parameters, error) {
	parameters := DefaultParameters()
	bindings := map[string]*int{
		"characterNgramSize":  &parameters.CharacterNgramSize,
		"tokenNgramSize":      &parameters.TokenNgramSize,
		"winnowingGramSize":   &parameters.WinnowingGramSize,
		"winnowingWindowSize": &parameters.WinnowingWindowSize,
		"minimumTileLength":   &parameters.MinimumTileLength,
		"gstMaxTokens":        &parameters.GSTMaxTokens,
		"lcsMaxTokens":        &parameters.LCSMaxTokens,
		"astNgramSize":        &parameters.ASTNgramSize,
		"treeEditMaxNodes":    &parameters.TreeEditMaxNodes,
		"levenshteinMaxRunes": &parameters.LevenshteinMaxRunes,
	}
	for key, target := range bindings {
		raw, exists := values[key]
		if !exists {
			continue
		}
		value, err := strconv.Atoi(raw)
		minimum := 1
		switch key {
		case "gstMaxTokens", "lcsMaxTokens", "treeEditMaxNodes", "levenshteinMaxRunes":
			minimum = 0
		}
		if err != nil || value < minimum {
			return Parameters{}, fmt.Errorf("%s must be an integer >= %d", key, minimum)
		}
		*target = value
	}
	return parameters, nil
}
