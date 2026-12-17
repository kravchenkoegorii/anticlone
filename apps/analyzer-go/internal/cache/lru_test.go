package cache

import "testing"

func TestLRUEvictsLeastRecentlyUsedValue(t *testing.T) {
	t.Parallel()
	cache := NewLRU[int](2)
	cache.Put("one", 1)
	cache.Put("two", 2)
	if _, ok := cache.Get("one"); !ok {
		t.Fatal("expected one in cache")
	}
	cache.Put("three", 3)
	if _, ok := cache.Get("two"); ok {
		t.Fatal("expected least recently used value to be evicted")
	}
}
