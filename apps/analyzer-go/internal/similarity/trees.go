package similarity

import (
	"crypto/sha256"
	"encoding/binary"
	"slices"

	"github.com/kravchenkoegorii/anticlone/apps/analyzer-go/internal/language"
)

// SubtreeHashes collects distinct ordered subtree hashes, including leaves.
func SubtreeHashes(roots []language.SyntaxNode) map[string]struct{} {
	hashes := make(map[string]struct{})
	var visit func(language.SyntaxNode) [sha256.Size]byte
	visit = func(node language.SyntaxNode) [sha256.Size]byte {
		encoded := binary.AppendUvarint(nil, uint64(len(node.Kind)))
		encoded = append(encoded, node.Kind...)
		for _, child := range node.Children {
			hash := visit(child)
			encoded = append(encoded, hash[:]...)
		}
		hash := sha256.Sum256(encoded)
		hashes[string(hash[:])] = struct{}{}
		return hash
	}
	for _, root := range roots {
		visit(root)
	}
	return hashes
}

func SubtreeJaccard(left, right map[string]struct{}) float64 {
	return jaccard(left, right)
}

type orderedTree struct {
	kinds    []string
	leftmost []int
	keyRoots []int
}

func indexTree(root language.SyntaxNode) orderedTree {
	// Index 0 stands for the empty forest. Real nodes use postorder indices.
	index := orderedTree{kinds: []string{""}, leftmost: []int{0}}
	var visit func(language.SyntaxNode) int
	visit = func(node language.SyntaxNode) int {
		start := len(index.kinds)
		for _, child := range node.Children {
			visit(child)
		}
		index.kinds = append(index.kinds, node.Kind)
		index.leftmost = append(index.leftmost, start)
		return len(index.kinds) - 1
	}
	visit(root)
	last := make([]int, len(index.kinds))
	for node := 1; node < len(index.kinds); node++ {
		last[index.leftmost[node]] = node
	}
	for node := 1; node < len(index.kinds); node++ {
		if last[index.leftmost[node]] == node {
			index.keyRoots = append(index.keyRoots, node)
		}
	}
	return index
}

// OrderedTreeSimilarity uses the Zhang–Shasha forest recurrence with unit
// insert, delete and relabel costs. skipped means the node limit was exceeded.
func OrderedTreeSimilarity(left, right language.SyntaxNode, nodeLimit int) (score float64, skipped bool) {
	a, b := indexTree(left), indexTree(right)
	n, m := len(a.kinds)-1, len(b.kinds)-1
	if exceedsLimit(n, m, nodeLimit) {
		return 0, true
	}
	if slices.Equal(a.kinds, b.kinds) && slices.Equal(a.leftmost, b.leftmost) {
		return 1, false
	}
	stride := m + 1
	tree := make([]int32, (n+1)*stride)
	forest := make([]int32, len(tree))
	for _, i := range a.keyRoots {
		for _, j := range b.keyRoots {
			lo, ro := a.leftmost[i]-1, b.leftmost[j]-1
			forest[lo*stride+ro] = 0
			for x := lo + 1; x <= i; x++ {
				forest[x*stride+ro] = int32(x - lo)
			}
			for y := ro + 1; y <= j; y++ {
				forest[lo*stride+y] = int32(y - ro)
			}
			for x := lo + 1; x <= i; x++ {
				for y := ro + 1; y <= j; y++ {
					position := x*stride + y
					best := min(forest[position-stride]+1, forest[position-1]+1)
					lx, ly := a.leftmost[x]-1, b.leftmost[y]-1
					if lx == lo && ly == ro {
						var relabel int32
						if a.kinds[x] != b.kinds[y] {
							relabel = 1
						}
						best = min(best, forest[position-stride-1]+relabel)
						tree[position] = best
					} else {
						best = min(best, forest[lx*stride+ly]+tree[position])
					}
					forest[position] = best
				}
			}
		}
	}
	return clamp(1 - float64(tree[n*stride+m])/float64(max(n, m))), false
}
