// Package candidates implements deterministic candidate selection before
// expensive comparison algorithms. It intentionally keeps all-pairs as the
// reference baseline for recall measurements.
package candidates

import (
	"crypto/sha256"
	"encoding/binary"
	"sort"
	"strings"
)

type Document struct {
	ID     string
	Tokens []string
}

type Pair struct {
	LeftID  string
	RightID string
	Shared  int
}

type Options struct {
	MinShared      int
	MaxFrequency   int
	MinLengthRatio float64
}

func AllPairs(documents []Document) []Pair {
	ordered := append([]Document(nil), documents...)
	sort.Slice(ordered, func(left, right int) bool { return ordered[left].ID < ordered[right].ID })
	pairs := make([]Pair, 0, len(ordered)*(len(ordered)-1)/2)
	for left := range ordered {
		for right := left + 1; right < len(ordered); right++ {
			pairs = append(pairs, Pair{LeftID: ordered[left].ID, RightID: ordered[right].ID})
		}
	}
	return pairs
}

// InvertedFingerprints returns pairs that share at least minShared selected
// fingerprints. Fingerprints occurring in more than maxFrequency submissions
// are omitted as likely starter-code boilerplate.
func InvertedFingerprints(documents []Document, minShared, maxFrequency int) []Pair {
	return InvertedFingerprintsWithOptions(documents, Options{MinShared: minShared, MaxFrequency: maxFrequency})
}

// InvertedFingerprintsWithOptions also rejects pairs whose token counts are
// too dissimilar. This prevents a tiny shared snippet from promoting a very
// large project while retaining an explicit all-pairs baseline for recall.
func InvertedFingerprintsWithOptions(documents []Document, options Options) []Pair {
	minShared, maxFrequency := options.MinShared, options.MaxFrequency
	if minShared < 1 {
		minShared = 1
	}
	if maxFrequency < 1 {
		maxFrequency = len(documents)
	}
	index := make(map[string][]string)
	for _, document := range documents {
		for fingerprint := range fingerprints(document.Tokens) {
			index[fingerprint] = append(index[fingerprint], document.ID)
		}
	}
	counts := make(map[string]int)
	lengths := make(map[string]int, len(documents))
	for _, document := range documents {
		lengths[document.ID] = len(document.Tokens)
	}
	for _, ids := range index {
		if len(ids) > maxFrequency {
			continue
		}
		sort.Strings(ids)
		for left := range ids {
			for right := left + 1; right < len(ids); right++ {
				counts[ids[left]+"\x00"+ids[right]]++
			}
		}
	}
	result := make([]Pair, 0)
	for key, shared := range counts {
		if shared < minShared {
			continue
		}
		ids := strings.Split(key, "\x00")
		if !compatibleLengths(lengths[ids[0]], lengths[ids[1]], options.MinLengthRatio) {
			continue
		}
		result = append(result, Pair{LeftID: ids[0], RightID: ids[1], Shared: shared})
	}
	sort.Slice(result, func(left, right int) bool {
		if result[left].LeftID == result[right].LeftID {
			return result[left].RightID < result[right].RightID
		}
		return result[left].LeftID < result[right].LeftID
	})
	return result
}

func compatibleLengths(left, right int, minimumRatio float64) bool {
	if minimumRatio <= 0 {
		return true
	}
	if left == 0 || right == 0 {
		return left == right
	}
	return float64(min(left, right))/float64(max(left, right)) >= minimumRatio
}

func Recall(candidates, relevant []Pair) float64 {
	if len(relevant) == 0 {
		return 1
	}
	selected := make(map[string]struct{}, len(candidates))
	for _, pair := range candidates {
		selected[pairKey(pair)] = struct{}{}
	}
	found := 0
	for _, pair := range relevant {
		if _, ok := selected[pairKey(pair)]; ok {
			found++
		}
	}
	return float64(found) / float64(len(relevant))
}

func pairKey(pair Pair) string {
	if pair.LeftID < pair.RightID {
		return pair.LeftID + "\x00" + pair.RightID
	}
	return pair.RightID + "\x00" + pair.LeftID
}

func fingerprints(tokens []string) map[string]struct{} {
	const gramSize, windowSize = 5, 4
	grams := make([]string, 0)
	if len(tokens) > 0 && len(tokens) <= gramSize {
		grams = append(grams, strings.Join(tokens, "\x00"))
	}
	for index := 0; index+gramSize <= len(tokens); index++ {
		grams = append(grams, strings.Join(tokens[index:index+gramSize], "\x00"))
	}
	if len(grams) == 0 {
		return map[string]struct{}{}
	}
	result := make(map[string]struct{})
	if len(grams) <= windowSize {
		result[grams[0]] = struct{}{}
		return result
	}
	for index := 0; index+windowSize <= len(grams); index++ {
		minimum := grams[index]
		for _, gram := range grams[index+1 : index+windowSize] {
			if fingerprintValue(gram) <= fingerprintValue(minimum) {
				minimum = gram
			}
		}
		result[minimum] = struct{}{}
	}
	return result
}

func fingerprintValue(value string) uint64 {
	digest := sha256.Sum256([]byte(value))
	return binary.BigEndian.Uint64(digest[:8])
}
