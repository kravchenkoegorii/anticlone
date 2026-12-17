package capabilities

import "testing"

func TestDefaultRegistry(t *testing.T) {
	registry := DefaultRegistry()

	if got, want := len(registry.Languages), 5; got != want {
		t.Fatalf("languages count = %d, want %d", got, want)
	}

	if got, want := len(registry.Algorithms), 9; got != want {
		t.Fatalf("algorithms count = %d, want %d", got, want)
	}
}
