# Threat model

## Scope and assets

The system processes student source archives, derived source bundles, analysis artifacts, review
labels, and authenticated instructor sessions. Raw archives and source code are confidential. A
similarity score is an academic-review signal, not a decision about misconduct.

## Trust boundaries

1. Browser to API: cookie-authenticated requests cross a CSRF and CORS boundary.
2. Browser to object storage: uploads use short-lived, upload-session-scoped presigned part URLs.
3. Backend services communicate over the Compose network. Local Compose publishes ports for
   the API, web UI, orchestrator, analyzer, PostgreSQL, Redis, and MinIO. See
   [compose.yaml](../compose.yaml) for the local port mappings.
4. ZIP archive to ingestion: archive metadata and files are untrusted until scanner and language
   filtering complete.

## Threats and controls

| Threat                                      | Control                                                                                                                                                                        | Residual risk / verification                                                         |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| Credential theft or session replay          | HttpOnly Strict SameSite session cookies, short access-token lifetime, refresh-token hashing and rotation, secure-cookie deployment setting                                    | HTTPS and strong production secrets are deployment requirements.                     |
| Cross-site request forgery                  | Double-submit CSRF token required for every state-changing endpoint                                                                                                            | Token remains readable by same-origin JavaScript by design.                          |
| Cross-tenant IDOR                           | Every course, upload, run, report, review, and source query filters by course membership; mutations require instructor/owner role; source retrieval also permits reviewer role | Maintain authorization tests as endpoints are added.                                 |
| Archive bombs, traversal, unsupported files | ZIP scanner limits file count, depth, total uncompressed bytes, file size, and compression ratio; paths are normalized and language allowlisted                                | Scanner must run before source extraction.                                           |
| Object-key guessing or replayed uploads     | UUID object keys, private buckets, multipart checksum verification, short presign TTL, expiring upload sessions, per-user active-upload limit                                  | Signed URLs are bearer capabilities until expiration.                                |
| Analyzer DoS / retry storm                  | Durable jobs, bounded queue concurrency, algorithm-level attempt tracking, run throttling, cancellation, and retry state                                                       | Add load-test limits before a public deployment.                                     |
| Source or secret leakage in logs/errors     | Structured request logging redacts authorization/cookie fields; client errors return safe messages; source bundles have bounded decompression and are never public             | Review new error paths and observability fields in code review.                      |
| Browser attacks                             | Explicit credentialed CORS allowlist and CSP/frame/referrer/content-type headers; production HSTS                                                                              | CSP is API-specific; web app requires its own asset policy when deployed separately. |

## Operational checks

- Production must set `COOKIE_SECURE=true`, unique `AUTH_ACCESS_SECRET` and
  `AUTH_REFRESH_PEPPER`, and a concrete comma-separated `WEB_ORIGINS` allowlist.
- Keep MinIO/S3 buckets private; do not expose derived source bundles or analysis artifacts.
- Run dependency/container-image scans in CI and test the full compose deployment before release.
- Treat deletion and retention as a separately audited lifecycle operation; do not erase a run
  until its raw archive, bundles, artifacts, database rows, and audit event policy are defined.
