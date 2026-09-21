package exacthash

import (
	"crypto/sha256"
	"encoding/hex"
	"testing"

	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/language"
	"github.com/kravchenkoegorii/antiplagitarism/apps/analyzer-go/internal/storage"
)

func TestExactHashReturnsFullEvidenceForIdenticalSubmissions(t *testing.T) {
	t.Parallel()
	content := []byte("export const sum = (a: number, b: number) => a + b;\n")
	digest := sha256.Sum256(content)
	file := storage.SourceFile{Path: "main.ts", Checksum: hex.EncodeToString(digest[:]), Content: content}
	adapter := language.Registry()["typescript"]
	left, err := Prepare(adapter, storage.SourceBundle{SubmissionKey: "alice", Checksum: "one", Files: []storage.SourceFile{file}}, "tokens")
	if err != nil {
		t.Fatal(err)
	}
	right, err := Prepare(adapter, storage.SourceBundle{SubmissionKey: "bob", Checksum: "two", Files: []storage.SourceFile{file}}, "tokens")
	if err != nil {
		t.Fatal(err)
	}
	comparison := Compare(left, right)
	if comparison.Score != 1 || len(comparison.Evidence) != 1 {
		t.Fatalf("comparison = %#v, want exact match with evidence", comparison)
	}
}

func TestRepresentationChangesPreparedHash(t *testing.T) {
	t.Parallel()
	content := []byte("const  value = 1;\n")
	digest := sha256.Sum256(content)
	bundle := storage.SourceBundle{
		SubmissionKey: "alice", Checksum: "bundle",
		Files: []storage.SourceFile{{Path: "main.ts", Checksum: hex.EncodeToString(digest[:]), Content: content}},
	}
	adapter := language.Registry()["typescript"]
	raw, err := Prepare(adapter, bundle, "raw")
	if err != nil {
		t.Fatal(err)
	}
	tokens, err := Prepare(adapter, bundle, "tokens")
	if err != nil {
		t.Fatal(err)
	}
	if raw.NormalizedHash == tokens.NormalizedHash {
		t.Fatal("different representations must produce distinct versioned artifacts")
	}
}
