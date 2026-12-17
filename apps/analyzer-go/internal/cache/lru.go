package cache

import (
	"container/list"
	"sync"
)

type entry[T any] struct {
	key   string
	value T
}

type LRU[T any] struct {
	mu       sync.Mutex
	capacity int
	items    map[string]*list.Element
	order    *list.List
}

func NewLRU[T any](capacity int) *LRU[T] {
	if capacity < 1 {
		capacity = 1
	}
	return &LRU[T]{capacity: capacity, items: make(map[string]*list.Element), order: list.New()}
}

func (cache *LRU[T]) Get(key string) (T, bool) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	element, ok := cache.items[key]
	if !ok {
		var zero T
		return zero, false
	}
	cache.order.MoveToFront(element)
	return element.Value.(entry[T]).value, true
}

func (cache *LRU[T]) Put(key string, value T) {
	cache.mu.Lock()
	defer cache.mu.Unlock()
	if element, ok := cache.items[key]; ok {
		element.Value = entry[T]{key: key, value: value}
		cache.order.MoveToFront(element)
		return
	}
	element := cache.order.PushFront(entry[T]{key: key, value: value})
	cache.items[key] = element
	if cache.order.Len() <= cache.capacity {
		return
	}
	oldest := cache.order.Back()
	if oldest == nil {
		return
	}
	cache.order.Remove(oldest)
	delete(cache.items, oldest.Value.(entry[T]).key)
}
