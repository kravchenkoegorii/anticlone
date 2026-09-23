package candidates

import (
	"crypto/sha256"
	"encoding/binary"
	"sort"
	"strings"
)

// MinHashLSH returns deterministic candidate pairs using token 5-grams and
// banded minhash signatures. It is a candidate filter only: final similarity
// remains the responsibility of the selected comparison algorithm.
func MinHashLSH(documents []Document, signatureSize, bands, minSharedBands int) []Pair {
	if signatureSize < 1 {
		signatureSize = 64
	}
	if bands < 1 || bands > signatureSize {
		bands = 8
	}
	if signatureSize%bands != 0 {
		bands = 1
	}
	if minSharedBands < 1 {
		minSharedBands = 1
	}
	rows := signatureSize / bands
	buckets := make(map[string][]string)
	lengths := make(map[string]int, len(documents))
	for _, document := range documents {
		lengths[document.ID] = len(document.Tokens)
		signature := minhashSignature(document.Tokens, signatureSize)
		for band := 0; band < bands; band++ {
			var builder strings.Builder
			builder.WriteString(string(rune(band)))
			for _, value := range signature[band*rows : (band+1)*rows] {
				var bytes [8]byte
				binary.BigEndian.PutUint64(bytes[:], value)
				builder.Write(bytes[:])
			}
			buckets[builder.String()] = append(buckets[builder.String()], document.ID)
		}
	}
	counts := make(map[string]int)
	for _, ids := range buckets {
		sort.Strings(ids)
		for left := range ids {
			for right := left + 1; right < len(ids); right++ {
				counts[ids[left]+"\x00"+ids[right]]++
			}
		}
	}
	pairs := make([]Pair, 0, len(counts))
	for key, shared := range counts {
		if shared < minSharedBands {
			continue
		}
		ids := strings.Split(key, "\x00")
		if !compatibleLengths(lengths[ids[0]], lengths[ids[1]], 0.25) {
			continue
		}
		pairs = append(pairs, Pair{LeftID: ids[0], RightID: ids[1], Shared: shared})
	}
	sort.Slice(pairs, func(left, right int) bool { return pairKey(pairs[left]) < pairKey(pairs[right]) })
	return pairs
}

func minhashSignature(tokens []string, signatureSize int) []uint64 {
	result := make([]uint64, signatureSize)
	for index := range result {
		result[index] = ^uint64(0)
	}
	shingles := make(map[string]struct{})
	if len(tokens) <= 5 && len(tokens) > 0 {
		shingles[strings.Join(tokens, "\x00")] = struct{}{}
	}
	for index := 0; index+5 <= len(tokens); index++ {
		shingles[strings.Join(tokens[index:index+5], "\x00")] = struct{}{}
	}
	for shingle := range shingles {
		for seed := range result {
			digest := sha256.Sum256([]byte(string(rune(seed)) + shingle))
			value := binary.BigEndian.Uint64(digest[:8])
			if value < result[seed] {
				result[seed] = value
			}
		}
	}
	return result
}
