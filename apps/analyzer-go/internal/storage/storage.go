package storage

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/url"
	"os"
	"strconv"

	"github.com/minio/minio-go/v7"
	"github.com/minio/minio-go/v7/pkg/credentials"
)

const defaultMaximumBundleBytes int64 = 96 * 1024 * 1024

type SourceFile struct {
	Path     string `json:"path"`
	Checksum string `json:"checksum"`
	Encoding string `json:"encoding"`
	Content  []byte `json:"content"`
}

type SourceBundle struct {
	FormatVersion int          `json:"formatVersion"`
	RulesVersion  string       `json:"rulesVersion"`
	SubmissionKey string       `json:"submissionKey"`
	Files         []SourceFile `json:"files"`
	Checksum      string       `json:"-"`
}

type ObjectStore interface {
	ReadSourceBundle(ctx context.Context, objectKey string) (SourceBundle, error)
	WriteArtifact(ctx context.Context, objectKey string, payload []byte) (int64, error)
}

type S3ObjectStore struct {
	client             *minio.Client
	sourceBucket       string
	artifactBucket     string
	maximumBundleBytes int64
}

func NewFromEnvironment() (*S3ObjectStore, error) {
	endpoint := environment("S3_ENDPOINT", "http://minio:9000")
	parsed, err := url.Parse(endpoint)
	if err != nil || parsed.Host == "" {
		return nil, fmt.Errorf("parse S3 endpoint: %w", err)
	}
	client, err := minio.New(parsed.Host, &minio.Options{
		Creds: credentials.NewStaticV4(
			environment("S3_ACCESS_KEY", "antiplagiarism"),
			environment("S3_SECRET_KEY", "antiplagiarism-secret"),
			"",
		),
		Secure: parsed.Scheme == "https",
		Region: environment("S3_REGION", "us-east-1"),
	})
	if err != nil {
		return nil, fmt.Errorf("create S3 client: %w", err)
	}
	maximum := defaultMaximumBundleBytes
	if raw := os.Getenv("ANALYZER_MAX_BUNDLE_BYTES"); raw != "" {
		parsedMaximum, parseErr := strconv.ParseInt(raw, 10, 64)
		if parseErr != nil || parsedMaximum < 1 {
			return nil, errors.New("ANALYZER_MAX_BUNDLE_BYTES must be a positive integer")
		}
		maximum = parsedMaximum
	}
	return &S3ObjectStore{
		client:             client,
		sourceBucket:       environment("S3_SOURCE_BUNDLES_BUCKET", "source-bundles"),
		artifactBucket:     environment("S3_ANALYSIS_ARTIFACTS_BUCKET", "analysis-artifacts"),
		maximumBundleBytes: maximum,
	}, nil
}

func (store *S3ObjectStore) ReadSourceBundle(
	ctx context.Context,
	objectKey string,
) (SourceBundle, error) {
	object, err := store.client.GetObject(ctx, store.sourceBucket, objectKey, minio.GetObjectOptions{})
	if err != nil {
		return SourceBundle{}, fmt.Errorf("get source bundle: %w", err)
	}
	compressed, err := io.ReadAll(io.LimitReader(object, store.maximumBundleBytes+1))
	closeErr := object.Close()
	if err != nil {
		return SourceBundle{}, fmt.Errorf("read source bundle: %w", err)
	}
	if closeErr != nil {
		return SourceBundle{}, fmt.Errorf("close source bundle: %w", closeErr)
	}
	if int64(len(compressed)) > store.maximumBundleBytes {
		return SourceBundle{}, errors.New("compressed source bundle exceeds the configured limit")
	}
	reader, err := gzip.NewReader(bytes.NewReader(compressed))
	if err != nil {
		return SourceBundle{}, fmt.Errorf("open source bundle gzip: %w", err)
	}
	uncompressed, err := io.ReadAll(io.LimitReader(reader, store.maximumBundleBytes+1))
	closeErr = reader.Close()
	if err != nil {
		return SourceBundle{}, fmt.Errorf("decompress source bundle: %w", err)
	}
	if closeErr != nil {
		return SourceBundle{}, fmt.Errorf("close source bundle gzip: %w", closeErr)
	}
	if int64(len(uncompressed)) > store.maximumBundleBytes {
		return SourceBundle{}, errors.New("source bundle exceeds the configured limit")
	}
	var bundle SourceBundle
	if err := json.Unmarshal(uncompressed, &bundle); err != nil {
		return SourceBundle{}, fmt.Errorf("decode source bundle: %w", err)
	}
	if bundle.FormatVersion != 1 || bundle.SubmissionKey == "" || len(bundle.Files) == 0 {
		return SourceBundle{}, errors.New("source bundle has an unsupported or incomplete format")
	}
	for _, file := range bundle.Files {
		if file.Path == "" || file.Checksum == "" {
			return SourceBundle{}, errors.New("source bundle contains incomplete file metadata")
		}
		digest := sha256.Sum256(file.Content)
		if hex.EncodeToString(digest[:]) != file.Checksum {
			return SourceBundle{}, fmt.Errorf("source file checksum mismatch: %s", file.Path)
		}
	}
	digest := sha256.Sum256(uncompressed)
	bundle.Checksum = hex.EncodeToString(digest[:])
	return bundle, nil
}

func (store *S3ObjectStore) WriteArtifact(
	ctx context.Context,
	objectKey string,
	payload []byte,
) (int64, error) {
	var compressed bytes.Buffer
	writer, err := gzip.NewWriterLevel(&compressed, gzip.BestCompression)
	if err != nil {
		return 0, err
	}
	if _, err := writer.Write(payload); err != nil {
		return 0, err
	}
	if err := writer.Close(); err != nil {
		return 0, err
	}
	size := int64(compressed.Len())
	_, err = store.client.PutObject(
		ctx,
		store.artifactBucket,
		objectKey,
		bytes.NewReader(compressed.Bytes()),
		size,
		minio.PutObjectOptions{ContentType: "application/gzip"},
	)
	if err != nil {
		return 0, fmt.Errorf("write analysis artifact: %w", err)
	}
	return size, nil
}

func environment(name, fallback string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return fallback
}
