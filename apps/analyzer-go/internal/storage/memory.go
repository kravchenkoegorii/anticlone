package storage

import (
	"context"
	"errors"
	"sync"
)

type MemoryObjectStore struct {
	mu        sync.RWMutex
	Bundles   map[string]SourceBundle
	Artifacts map[string][]byte
}

func NewMemoryObjectStore() *MemoryObjectStore {
	return &MemoryObjectStore{
		Bundles:   make(map[string]SourceBundle),
		Artifacts: make(map[string][]byte),
	}
}

func (store *MemoryObjectStore) ReadSourceBundle(
	ctx context.Context,
	objectKey string,
) (SourceBundle, error) {
	if err := ctx.Err(); err != nil {
		return SourceBundle{}, err
	}
	store.mu.RLock()
	defer store.mu.RUnlock()
	bundle, ok := store.Bundles[objectKey]
	if !ok {
		return SourceBundle{}, errors.New("source bundle was not found")
	}
	return bundle, nil
}

func (store *MemoryObjectStore) WriteArtifact(
	ctx context.Context,
	objectKey string,
	payload []byte,
) (int64, error) {
	if err := ctx.Err(); err != nil {
		return 0, err
	}
	store.mu.Lock()
	defer store.mu.Unlock()
	store.Artifacts[objectKey] = append([]byte(nil), payload...)
	return int64(len(payload)), nil
}
