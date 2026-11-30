// Package similarity contains deterministic, language-agnostic comparison
// algorithms. Language adapters only construct the common document model.
package similarity

import (
	"crypto/sha256"
	"encoding/binary"
	"errors"
	"math"
	"sort"
	"strings"
	"unicode"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/exacthash"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/storage"
)

const (
	ExactHash             = "exact-hash"
	CharacterNgramJaccard = "character-ngram-jaccard"
	TokenNgramJaccard     = "token-ngram-jaccard"
	Winnowing             = "winnowing"
	GreedyStringTiling    = "greedy-string-tiling"
	LCS                   = "longest-common-subsequence"
	ASTSubtree            = "ast-subtree"
	TreeEditDistance      = "tree-edit-distance"
	Levenshtein           = "levenshtein"
)

type Parameters struct {
	CharacterNgramSize  int `json:"characterNgramSize"`
	TokenNgramSize      int `json:"tokenNgramSize"`
	WinnowingGramSize   int `json:"winnowingGramSize"`
	WinnowingWindowSize int `json:"winnowingWindowSize"`
	GSTMaxTokens        int `json:"gstMaxTokens"`
	MinimumTileLength   int `json:"minimumTileLength"`
	LCSMaxTokens        int `json:"lcsMaxTokens"`
	ASTNgramSize        int `json:"astNgramSize"`
	TreeEditMaxNodes    int `json:"treeEditMaxNodes"`
	LevenshteinMaxRunes int `json:"levenshteinMaxRunes"`
}

func DefaultParameters() Parameters {
	return Parameters{
		CharacterNgramSize: 5, TokenNgramSize: 5,
		WinnowingGramSize: 5, WinnowingWindowSize: 4,
		MinimumTileLength: 4, LCSMaxTokens: 600, GSTMaxTokens: 1_200,
		ASTNgramSize: 3, TreeEditMaxNodes: 500,
		LevenshteinMaxRunes: 2_000,
	}
}

var Algorithms = []string{
	ExactHash,
	CharacterNgramJaccard,
	TokenNgramJaccard,
	Winnowing,
	GreedyStringTiling,
	LCS,
	ASTSubtree,
	TreeEditDistance,
	Levenshtein,
}

func Version(algorithm string) string {
	if algorithm == ASTSubtree || algorithm == TreeEditDistance {
		return algorithm + "-1.2.0"
	}
	return algorithm + "-1.1.0"
}

type File struct {
	Source     string
	TokenLines []language.TokenLine
	Syntax     []string
	Path       string
	Text       string
	Lines      int
	Functions  []Function
}

type Function struct {
	Source     string
	TokenLines []language.TokenLine
	Text       string
	Tokens     []string
	Syntax     []string
	StartLine  int
	EndLine    int
}

type tokenLocation struct {
	path string
	language.TokenLine
}

type Document struct {
	TokenLocations []tokenLocation
	SubmissionKey  string
	Text           string
	Tokens         []string
	Syntax         []string
	Files          []File
}

func Prepare(adapter language.Adapter, bundle storage.SourceBundle, representation string) (Document, error) {
	return prepare(adapter, bundle, representation, true)
}

func PrepareForScoring(adapter language.Adapter, bundle storage.SourceBundle, representation string) (Document, error) {
	return prepare(adapter, bundle, representation, false)
}

func prepare(adapter language.Adapter, bundle storage.SourceBundle, representation string, withLocations bool) (Document, error) {
	files := append([]storage.SourceFile(nil), bundle.Files...)
	sort.Slice(files, func(left, right int) bool { return files[left].Path < files[right].Path })
	document := Document{SubmissionKey: bundle.SubmissionKey, Files: make([]File, 0, len(files))}
	var text strings.Builder
	for _, file := range files {
		if !adapter.Accepts(file.Path) {
			return Document{}, errors.New("source bundle contains a cross-language file")
		}
		normalized, err := adapter.Normalize(file.Path, file.Content, representation)
		if err != nil {
			return Document{}, err
		}
		syntax, err := adapter.Normalize(file.Path, file.Content, "syntax")
		if err != nil {
			return Document{}, err
		}
		text.WriteString(file.Path)
		text.WriteByte(0)
		text.WriteString(normalized)
		text.WriteByte(0)
		document.Tokens = append(document.Tokens, strings.Fields(normalized)...)
		fileSyntax := nodeKinds(syntax)
		document.Syntax = append(document.Syntax, fileSyntax...)
		parsed, err := adapter.Parse(file.Path, file.Content)
		if err != nil {
			return Document{}, err
		}
		source := strings.ReplaceAll(strings.ReplaceAll(string(file.Content), "\r\n", "\n"), "\r", "\n")
		preparedFile := File{Path: file.Path, Source: source, Text: normalized, Syntax: fileSyntax, Lines: lineCount(source)}
		if withLocations {
			preparedFile.TokenLines = language.TokenLines(file.Content, adapter.ID(), representation)
			locations := locateTokens(file.Path, preparedFile.TokenLines, len(strings.Fields(normalized)))
			document.TokenLocations = append(document.TokenLocations, locations...)
		}
		sourceLines := strings.Split(source, "\n")
		for _, boundary := range parsed.Functions {
			start, end := int(boundary.StartLine), int(boundary.EndLine)
			if start < 1 || end < start || start > len(sourceLines) {
				continue
			}
			end = min(end, len(sourceLines))
			fragment := strings.Join(sourceLines[start-1:end], "\n")
			functionText, normalizeErr := adapter.Normalize(file.Path, []byte(fragment), representation)
			if normalizeErr != nil {
				continue
			}
			functionSyntax, syntaxErr := adapter.Normalize(file.Path, []byte(fragment), "syntax")
			if syntaxErr != nil {
				continue
			}
			function := Function{Source: fragment, Text: functionText, Tokens: strings.Fields(functionText), Syntax: nodeKinds(functionSyntax), StartLine: start, EndLine: end}
			if withLocations {
				function.TokenLines = language.TokenLines([]byte(fragment), adapter.ID(), representation)
			}
			preparedFile.Functions = append(preparedFile.Functions, function)
		}
		document.Files = append(document.Files, preparedFile)
	}
	document.Text = text.String()
	return document, nil
}

func Compare(algorithm string, left, right Document) (exacthash.Comparison, error) {
	return CompareWithParameters(algorithm, left, right, DefaultParameters())
}

func CompareWithParameters(algorithm string, left, right Document, parameters Parameters) (exacthash.Comparison, error) {
	return compareWithParameters(algorithm, left, right, parameters, true)
}

// ScoreWithParameters computes the same score without constructing source evidence.
func ScoreWithParameters(algorithm string, left, right Document, parameters Parameters) (exacthash.Comparison, error) {
	return compareWithParameters(algorithm, left, right, parameters, false)
}

func compareWithParameters(algorithm string, left, right Document, parameters Parameters, withEvidence bool) (exacthash.Comparison, error) {
	comparison := exacthash.Comparison{
		LeftSubmissionKey: left.SubmissionKey, RightSubmissionKey: right.SubmissionKey,
		Evidence: []exacthash.Evidence{},
	}
	var score float64
	var evidence []exacthash.Evidence
	switch algorithm {
	case ExactHash:
		if left.Text == right.Text {
			score = 1
		}
	case CharacterNgramJaccard:
		score = jaccard(charNgrams(left.Text, parameters.CharacterNgramSize), charNgrams(right.Text, parameters.CharacterNgramSize))
	case TokenNgramJaccard:
		score = jaccard(tokenNgrams(left.Tokens, parameters.TokenNgramSize), tokenNgrams(right.Tokens, parameters.TokenNgramSize))
	case Winnowing:
		score = jaccard(fingerprints(left.Tokens, parameters.WinnowingGramSize, parameters.WinnowingWindowSize), fingerprints(right.Tokens, parameters.WinnowingGramSize, parameters.WinnowingWindowSize))
	case GreedyStringTiling:
		comparison.Truncated = exceedsLimit(len(left.Tokens), len(right.Tokens), parameters.GSTMaxTokens)
		var tiles []tile
		score, tiles = greedyStringTiling(limit(left.Tokens, parameters.GSTMaxTokens), limit(right.Tokens, parameters.GSTMaxTokens), parameters.MinimumTileLength)
		if withEvidence {
			evidence = tileEvidence(left, right, tiles)
		}
	case LCS:
		comparison.Truncated = exceedsLimit(len(left.Tokens), len(right.Tokens), parameters.LCSMaxTokens)
		score = lcsSimilarity(left.Tokens, right.Tokens, parameters.LCSMaxTokens)
	case ASTSubtree:
		score = jaccard(tokenNgrams(left.Syntax, parameters.ASTNgramSize), tokenNgrams(right.Syntax, parameters.ASTNgramSize))
	case TreeEditDistance:
		comparison.Truncated = exceedsLimit(len(left.Syntax), len(right.Syntax), parameters.TreeEditMaxNodes)
		score = editSimilarity(left.Syntax, right.Syntax, parameters.TreeEditMaxNodes)
	case Levenshtein:
		leftRunes, rightRunes := runeStrings(left.Text), runeStrings(right.Text)
		comparison.Truncated = exceedsLimit(len(leftRunes), len(rightRunes), parameters.LevenshteinMaxRunes)
		score = editSimilarity(leftRunes, rightRunes, parameters.LevenshteinMaxRunes)
	default:
		return comparison, errors.New("unsupported comparison algorithm")
	}
	comparison.Score = clamp(score)
	if len(evidence) > 0 {
		comparison.Evidence = evidence
	} else if withEvidence && comparison.Score > 0 {
		comparison.Evidence = wholeFileEvidence(left, right)
	}
	return comparison, nil
}

func runeStrings(value string) []string {
	runes := []rune(value)
	result := make([]string, len(runes))
	for index, item := range runes {
		result[index] = string(item)
	}
	return result
}

// CompareScoped compares a project as a whole or corresponding files. File
// scope averages comparable files by their normalized size and retains only
// evidence for files that actually contributed to the score.
func CompareScoped(algorithm string, left, right Document, scope string) (exacthash.Comparison, error) {
	return CompareScopedWithParameters(algorithm, left, right, scope, DefaultParameters())
}

func CompareScopedWithParameters(algorithm string, left, right Document, scope string, parameters Parameters) (exacthash.Comparison, error) {
	if scope == "" || scope == "project" {
		return CompareWithParameters(algorithm, left, right, parameters)
	}
	if scope == "function" {
		return compareFunctions(algorithm, left, right, parameters)
	}
	if scope != "file" {
		return exacthash.Comparison{}, errors.New("unsupported comparison scope")
	}
	rightFiles := make(map[string]File, len(right.Files))
	for _, file := range right.Files {
		rightFiles[file.Path] = file
	}
	result := exacthash.Comparison{LeftSubmissionKey: left.SubmissionKey, RightSubmissionKey: right.SubmissionKey, Evidence: []exacthash.Evidence{}}
	weight, total := 0, 0.0
	for _, leftFile := range left.Files {
		rightFile, found := rightFiles[leftFile.Path]
		if !found {
			continue
		}
		comparison, err := CompareWithParameters(algorithm, fileDocument(left.SubmissionKey, leftFile), fileDocument(right.SubmissionKey, rightFile), parameters)
		if err != nil {
			return result, err
		}
		result.Truncated = result.Truncated || comparison.Truncated
		fileWeight := max(len([]rune(leftFile.Text)), len([]rune(rightFile.Text)))
		if fileWeight == 0 {
			fileWeight = 1
		}
		total += comparison.Score * float64(fileWeight)
		weight += fileWeight
		if comparison.Score > 0 {
			result.Evidence = append(result.Evidence, comparison.Evidence...)
		}
	}
	if weight > 0 {
		result.Score = total / float64(weight)
	}
	return result, nil
}

func compareFunctions(algorithm string, left, right Document, parameters Parameters) (exacthash.Comparison, error) {
	type located struct {
		file     File
		function Function
		index    int
	}
	leftFunctions, rightFunctions := make([]located, 0), make([]located, 0)
	for _, file := range left.Files {
		for _, function := range file.Functions {
			leftFunctions = append(leftFunctions, located{file, function, len(leftFunctions)})
		}
	}
	for _, file := range right.Files {
		for _, function := range file.Functions {
			rightFunctions = append(rightFunctions, located{file, function, len(rightFunctions)})
		}
	}
	result := exacthash.Comparison{LeftSubmissionKey: left.SubmissionKey, RightSubmissionKey: right.SubmissionKey, Evidence: []exacthash.Evidence{}}
	if len(leftFunctions) == 0 || len(rightFunctions) == 0 {
		return result, nil
	}
	type candidate struct {
		left, right int
		score       float64
		evidence    []exacthash.Evidence
	}
	candidates := make([]candidate, 0, len(leftFunctions)*len(rightFunctions))
	for leftIndex, leftFunction := range leftFunctions {
		for rightIndex, rightFunction := range rightFunctions {
			comparison, err := CompareWithParameters(algorithm, functionDocument(left.SubmissionKey, leftFunction.file.Path, leftFunction.function), functionDocument(right.SubmissionKey, rightFunction.file.Path, rightFunction.function), parameters)
			if err != nil {
				return result, err
			}
			result.Truncated = result.Truncated || comparison.Truncated
			for index := range comparison.Evidence {
				comparison.Evidence[index].StartLine += leftFunction.function.StartLine - 1
				comparison.Evidence[index].EndLine += leftFunction.function.StartLine - 1
				comparison.Evidence[index].RightStartLine += rightFunction.function.StartLine - 1
				comparison.Evidence[index].RightEndLine += rightFunction.function.StartLine - 1
			}
			candidates = append(candidates, candidate{leftIndex, rightIndex, comparison.Score, comparison.Evidence})
		}
	}
	sort.SliceStable(candidates, func(a, b int) bool { return candidates[a].score > candidates[b].score })
	usedLeft, usedRight := make(map[int]bool), make(map[int]bool)
	for _, candidate := range candidates {
		if usedLeft[candidate.left] || usedRight[candidate.right] {
			continue
		}
		usedLeft[candidate.left], usedRight[candidate.right] = true, true
		result.Score += candidate.score
		if candidate.score > 0 {
			result.Evidence = append(result.Evidence, candidate.evidence...)
		}
	}
	result.Score = result.Score / float64(max(len(leftFunctions), len(rightFunctions)))
	return result, nil
}

func fileDocument(submissionKey string, file File) Document {
	tokens := strings.Fields(file.Text)
	return Document{SubmissionKey: submissionKey, Text: file.Text, Tokens: tokens, Syntax: file.Syntax, Files: []File{file}, TokenLocations: locateTokens(file.Path, file.TokenLines, len(tokens))}
}

func functionDocument(submissionKey, path string, function Function) Document {
	return Document{SubmissionKey: submissionKey, Text: function.Text, Tokens: function.Tokens, Syntax: function.Syntax, TokenLocations: locateTokens(path, function.TokenLines, len(function.Tokens)), Files: []File{{Path: path, Source: function.Source, Text: function.Text, Lines: function.EndLine - function.StartLine + 1}}}
}

func locateTokens(path string, lines []language.TokenLine, count int) []tokenLocation {
	locations := make([]tokenLocation, count)
	if len(lines) == count {
		for index, line := range lines {
			locations[index] = tokenLocation{path, line}
		}
	}
	return locations
}

const maxEvidencePerPair = 24

func wholeFileEvidence(left, right Document) []exacthash.Evidence {
	result := make([]exacthash.Evidence, 0)
	rightFiles := make(map[string]File, len(right.Files))
	for _, file := range right.Files {
		rightFiles[file.Path] = file
	}
	for _, leftFile := range left.Files {
		rightFile, found := rightFiles[leftFile.Path]
		if len(left.Files) == 1 && len(right.Files) == 1 {
			rightFile, found = right.Files[0], true
		}
		if found {
			result = append(result, matchingLineEvidence(leftFile, rightFile, maxEvidencePerPair-len(result))...)
		}
		if len(result) == maxEvidencePerPair {
			break
		}
	}
	return result
}

func matchingLineEvidence(left, right File, budget int) []exacthash.Evidence {
	leftLines, rightLines := strings.Split(left.Source, "\n"), strings.Split(right.Source, "\n")
	leftStarts, rightStarts := lineOffsets(leftLines), lineOffsets(rightLines)
	rightPositions := make(map[string]int)
	for index, line := range rightLines {
		key := strings.TrimSpace(line)
		if _, exists := rightPositions[key]; !exists {
			rightPositions[key] = index
		}
	}
	result := make([]exacthash.Evidence, 0)
	for leftIndex := 0; leftIndex < len(leftLines) && len(result) < budget; leftIndex++ {
		key := strings.TrimSpace(leftLines[leftIndex])
		if !strings.ContainsFunc(key, func(r rune) bool { return unicode.IsLetter(r) || unicode.IsDigit(r) }) {
			continue
		}
		rightIndex, found := rightPositions[key]
		if !found {
			continue
		}
		length := 1
		for leftIndex+length < len(leftLines) && rightIndex+length < len(rightLines) &&
			strings.TrimSpace(leftLines[leftIndex+length]) == strings.TrimSpace(rightLines[rightIndex+length]) {
			length++
		}
		result = append(result, exacthash.Evidence{
			Kind: "shared-source-lines", LeftPath: left.Path, RightPath: right.Path,
			StartLine: leftIndex + 1, EndLine: leftIndex + length,
			RightStartLine: rightIndex + 1, RightEndLine: rightIndex + length,
			LeftStartOffset: leftStarts[leftIndex], LeftEndOffset: leftStarts[leftIndex+length-1] + len(leftLines[leftIndex+length-1]),
			RightStartOffset: rightStarts[rightIndex], RightEndOffset: rightStarts[rightIndex+length-1] + len(rightLines[rightIndex+length-1]),
		})
		leftIndex += length - 1
	}
	return result
}

func lineOffsets(lines []string) []int {
	starts := make([]int, len(lines))
	for index := 1; index < len(lines); index++ {
		starts[index] = starts[index-1] + len(lines[index-1]) + 1
	}
	return starts
}

func charNgrams(value string, size int) map[string]struct{} {
	result := make(map[string]struct{})
	runes := []rune(value)
	if len(runes) == 0 {
		return result
	}
	if len(runes) <= size {
		result[string(runes)] = struct{}{}
		return result
	}
	for index := 0; index+size <= len(runes); index++ {
		result[string(runes[index:index+size])] = struct{}{}
	}
	return result
}

func tokenNgrams(tokens []string, size int) map[string]struct{} {
	result := make(map[string]struct{})
	if len(tokens) == 0 {
		return result
	}
	if len(tokens) <= size {
		result[strings.Join(tokens, "\x00")] = struct{}{}
		return result
	}
	for index := 0; index+size <= len(tokens); index++ {
		result[strings.Join(tokens[index:index+size], "\x00")] = struct{}{}
	}
	return result
}

func jaccard(left, right map[string]struct{}) float64 {
	if len(left) == 0 && len(right) == 0 {
		return 1
	}
	intersection := 0
	for value := range left {
		if _, found := right[value]; found {
			intersection++
		}
	}
	return float64(intersection) / float64(len(left)+len(right)-intersection)
}

func fingerprints(tokens []string, gramSize, windowSize int) map[string]struct{} {
	grams := tokenNgramSequence(tokens, gramSize)
	if len(grams) == 0 {
		return map[string]struct{}{}
	}
	if len(grams) <= windowSize {
		return map[string]struct{}{grams[0]: {}}
	}
	result := make(map[string]struct{})
	for index := 0; index+windowSize <= len(grams); index++ {
		minimum := grams[index]
		for _, value := range grams[index+1 : index+windowSize] {
			if fingerprintValue(value) <= fingerprintValue(minimum) {
				minimum = value
			}
		}
		result[minimum] = struct{}{}
	}
	return result
}

func tokenNgramSequence(tokens []string, size int) []string {
	if len(tokens) == 0 {
		return nil
	}
	if len(tokens) <= size {
		return []string{strings.Join(tokens, "\x00")}
	}
	result := make([]string, 0, len(tokens)-size+1)
	for index := 0; index+size <= len(tokens); index++ {
		result = append(result, strings.Join(tokens[index:index+size], "\x00"))
	}
	return result
}

func fingerprintValue(value string) uint64 {
	digest := sha256.Sum256([]byte(value))
	return binary.BigEndian.Uint64(digest[:8])
}

type tile struct{ left, right, length int }

func greedyStringTiling(left, right []string, minimumTile int) (float64, []tile) {
	if len(left) == 0 && len(right) == 0 {
		return 1, nil
	}
	usedLeft, usedRight := make([]bool, len(left)), make([]bool, len(right))
	covered := 0
	accepted := make([]tile, 0)
	current, next := make([]int, len(right)+1), make([]int, len(right)+1)
	for {
		bestLength := minimumTile - 1
		matches := make([]tile, 0)
		// Longest unused common prefix at each position, computed from the
		// next diagonal cell. Walk backward and accept ties in original order.
		clear(next)
		for leftIndex := len(left) - 1; leftIndex >= 0; leftIndex-- {
			for rightIndex := len(right) - 1; rightIndex >= 0; rightIndex-- {
				length := 0
				if !usedLeft[leftIndex] && !usedRight[rightIndex] && left[leftIndex] == right[rightIndex] {
					length = next[rightIndex+1] + 1
				}
				current[rightIndex] = length
				if length > bestLength {
					bestLength = length
					matches = matches[:0]
				}
				if length == bestLength && length >= minimumTile {
					matches = append(matches, tile{leftIndex, rightIndex, length})
				}
			}
			current, next = next, current
		}
		if bestLength < minimumTile {
			break
		}
		for index := len(matches) - 1; index >= 0; index-- {
			found := matches[index]
			overlaps := false
			for offset := 0; offset < found.length; offset++ {
				if usedLeft[found.left+offset] || usedRight[found.right+offset] {
					overlaps = true
					break
				}
			}
			if overlaps {
				continue
			}
			for offset := 0; offset < found.length; offset++ {
				usedLeft[found.left+offset], usedRight[found.right+offset] = true, true
			}
			covered += found.length
			accepted = append(accepted, found)
		}
	}
	return float64(covered) / float64(max(len(left), len(right))), accepted
}

func tileEvidence(left, right Document, tiles []tile) []exacthash.Evidence {
	if len(left.TokenLocations) != len(left.Tokens) || len(right.TokenLocations) != len(right.Tokens) {
		return nil
	}
	var result []exacthash.Evidence
	for _, found := range tiles {
		for offset := 0; offset < found.length && len(result) < maxEvidencePerPair; {
			leftStart, rightStart := found.left+offset, found.right+offset
			ls, rs := left.TokenLocations[leftStart], right.TokenLocations[rightStart]
			length := 1
			for offset+length < found.length &&
				left.TokenLocations[leftStart+length].path == ls.path && right.TokenLocations[rightStart+length].path == rs.path {
				length++
			}
			if ls.path != "" && rs.path != "" {
				le, re := left.TokenLocations[leftStart+length-1], right.TokenLocations[rightStart+length-1]
				result = append(result, exacthash.Evidence{
					Kind: "gst-tile", LeftPath: ls.path, RightPath: rs.path,
					StartLine: ls.Start, EndLine: le.End, RightStartLine: rs.Start, RightEndLine: re.End,
					LeftStartToken: leftStart, RightStartToken: rightStart, TokenLength: length,
				})
			}
			offset += length
		}
		if len(result) == maxEvidencePerPair {
			break
		}
	}
	return result
}

func lcsSimilarity(left, right []string, limitSize int) float64 {
	left, right = limit(left, limitSize), limit(right, limitSize)
	if len(left) == 0 && len(right) == 0 {
		return 1
	}
	if len(left) == 0 || len(right) == 0 {
		return 0
	}
	row := make([]int, len(right)+1)
	for _, leftToken := range left {
		previous := 0
		for rightIndex, rightToken := range right {
			current := row[rightIndex+1]
			if leftToken == rightToken {
				row[rightIndex+1] = previous + 1
			} else {
				row[rightIndex+1] = max(row[rightIndex+1], row[rightIndex])
			}
			previous = current
		}
	}
	return float64(row[len(right)]) / float64(max(len(left), len(right)))
}

func editSimilarity(left, right []string, limitSize int) float64 {
	left, right = limit(left, limitSize), limit(right, limitSize)
	if len(left) == 0 && len(right) == 0 {
		return 1
	}
	previous := make([]int, len(right)+1)
	current := make([]int, len(right)+1)
	for index := range previous {
		previous[index] = index
	}
	for leftIndex, leftToken := range left {
		current[0] = leftIndex + 1
		for rightIndex, rightToken := range right {
			cost := 0
			if leftToken != rightToken {
				cost = 1
			}
			current[rightIndex+1] = min(min(previous[rightIndex+1]+1, current[rightIndex]+1), previous[rightIndex]+cost)
		}
		previous, current = current, previous
	}
	return 1 - float64(previous[len(right)])/float64(max(len(left), len(right)))
}

func nodeKinds(value string) []string {
	result := make([]string, 0)
	for index := 0; index < len(value); index++ {
		if value[index] != '(' {
			continue
		}
		start := index + 1
		for index+1 < len(value) && ((value[index+1] >= 'a' && value[index+1] <= 'z') || (value[index+1] >= 'A' && value[index+1] <= 'Z') || value[index+1] == '_') {
			index++
		}
		if start < index+1 {
			result = append(result, value[start:index+1])
		}
	}
	return result
}

func lineCount(value string) int {
	if value == "" {
		return 0
	}
	return strings.Count(value, "\n") + 1
}
func exceedsLimit(left, right, size int) bool {
	return size > 0 && (left > size || right > size)
}

func limit(values []string, size int) []string {
	if size == 0 || len(values) <= size {
		return values
	}
	return values[:size]
}
func clamp(value float64) float64 { return math.Max(0, math.Min(1, value)) }
