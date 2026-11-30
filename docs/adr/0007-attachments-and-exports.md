# ADR-0007: Attachments and CSV exports

- Status: accepted; export delivery superseded by [ADR-0008](0008-background-jobs-and-live-events.md) (asynchronous exports)
- Date: 2026-11-29

## Context

Incidents need evidence files: photos and documents. Managers need CSV exports.

The specification asks that uploads:

- be stored in S3-compatible storage, never on the web server;
- be limited to 10 MB;
- be limited to PNG, JPEG and PDF, judged by content sniffing, never by the client's MIME type or extension;
- get randomized, tenant-prefixed keys;
- be downloaded through short-lived presigned URLs issued after an authorization check.

Exports must be stored the same way and delivered as presigned, expiring URLs. Export endpoints need a stricter rate limit.

## Decision

### Storage access

- **AWS SDK v3 only**, against RustFS locally (ADR-0002).
- **Two S3 clients share the credentials:**
  - one calls `S3_ENDPOINT` (`http://storage:9000` in compose);
  - the other only signs URLs for `S3_PUBLIC_ENDPOINT` (`http://localhost:9000`), because the host is part of a SigV4 signature. This is the same split as Keycloak's issuer and back-channel.
- **Compatibility:** path-style addressing, and checksums only when an operation requires them. The SDK's newer default checksums are not implemented by every S3-compatible store.
- **Failure:** a storage error is a `503` (`File storage is temporarily unavailable.`), never a `500`.

### Upload pipeline

`POST /incidents/{id}/attachments` takes `multipart/form-data` with exactly one part, `file`.

1. **Guards:** authentication, rate limits and the route's capability (`incident:edit`) run before a byte of the body is read. Viewers are refused before uploading anything.
2. **Receiving:** multer keeps the file in memory and stops at 10 MiB, which is a `413`. It also refuses other fields and parts. File names are read as UTF-8; busboy's Latin-1 default garbled accented names, as the integration test showed.
3. **Validation:**
   - the type comes from the first bytes: the PNG signature, the JPEG SOI marker, `%PDF-`;
   - the declared MIME type is ignored;
   - a name whose extension contradicts the content (`invoice.pdf` that is a PNG, `photo.png.exe`) is a `415`, not silently renamed;
   - a name without an extension gets the canonical one;
   - names are reduced to their last path segment, stripped of control and text-reversing characters, NFC-normalized and shortened to 200 characters. They are only ever displayed.
4. **Authorization:** in a short tenant transaction, the caller must be allowed to edit the incident (`canEditIncident`), and the incident must not be closed.
5. **Storing:** the object is written outside any transaction, at `<tenant_id>/incidents/<incident_id>/<random uuid>`. The database's check constraint enforces the tenant prefix.
6. **Recording:** a second short transaction locks the incident, checks it again, and inserts the row and its audit entry. If that fails, the object is deleted again.

The route opts out of the per-request transaction (`@OutsideTenantTransaction()`, `RequestTransactions.run`). Otherwise a slow client could hold a pooled database connection for the whole upload.

Attaching evidence counts as editing the incident: managers and admins on any open incident, reporters on their own while it is `reported`. The role matrix has no separate row for it.

### Downloads

`GET /attachments/{id}/download` finds the row in the caller's tenant (a `404` otherwise) and returns `{ url, expires_at }`. The URL:

- is valid for `ATTACHMENT_URL_TTL_SECONDS` (300 by default);
- forces `Content-Disposition: attachment` with the stored name (an ASCII fallback plus RFC 8187 UTF-8);
- forces `Content-Type` to the sniffed type, so a file is never rendered inline from the storage origin.

Changing any signed parameter invalidates the signature.

### CSV export

`POST /exports/incidents` (`export:csv`: managers and admins) takes the list filters in a JSON body.

- **The query:** one parameterized query, scoped by RLS, whose joins also match on `tenant_id`.
- **The file:** RFC 4180, UTF-8 with a BOM, CRLF line endings. Cells that start like a spreadsheet formula (`= + - @`, tab, CR) get a leading apostrophe, to defuse "CSV injection". So does a formula character after a `;`, tab or line break inside a value (after any spaces): Excel splits on the locale's list separator, `;` in much of Europe, and imports may split on tabs, so `Spill;=1+1` would otherwise open as a second cell holding a formula. Titles and site names are single-line: the API refuses control characters in them.
- **Delivery:**
  - stored at `<tenant_id>/exports/<uuid>.csv` in the exports bucket, whose lifecycle rule deletes objects after a day;
  - returned as a presigned URL valid for `EXPORT_URL_TTL_SECONDS` (900 by default);
  - audited as `export.created` with the row count and the filters.
- **Size:** the export is synchronous and capped at 10,000 rows (`422` beyond that). M7 moves it to the `export-csv` background job with progress, where larger exports belong.
- **Rate limit:** a third named throttler, `export`, keyed per user, applies only to `@ExportRateLimit()` routes (`RATE_LIMIT_EXPORT_MAX_REQUESTS`, 5 per window by default), on top of the IP and user limits.

## Consequences

- **Memory:** an upload is held in memory, up to 10 MiB per request; the rate limits bound concurrency. Streaming straight to storage would need a multipart upload and a way to undo it on validation failure, and isn't worth it at this size.
- **No content scanning:** PDFs can carry scripts, and images can be crafted to exploit decoders. Files are always served as downloads from the storage origin, never inline from the app's origin. Malware scanning is out of scope for this reference implementation.
- **No attachment deletion yet.** The audit trail records every upload, and removing evidence needs its own rule and audit entry (admin pages, M9).
- **Orphaned objects:** if the API dies between storing an object and recording it, the object stays unreferenced. Its key is random and unlisted, and a sweep can compare keys with rows.

## Verification

- **Unit tests:**
  - sniffing: the three types, HTML, SVG, executables, GIF, ZIP and truncated signatures;
  - names: path traversal, control and bidirectional characters, normalization, length, extension checks;
  - CSV quoting and formula neutralization;
  - presigned URLs, which are offline;
  - the transaction opt-out.
- **`test/domain/attachments-and-exports.int-spec.ts`**, with PostgreSQL and RustFS (the compose image):
  - random, tenant-prefixed keys; the declared type ignored;
  - spoofed and contradicting names refused (415), with nothing stored;
  - exactly 10 MiB accepted and one byte more refused (413), with nothing stored;
  - empty files, extra fields and missing files refused;
  - the edit rule, and closed incidents;
  - downloads with name and type;
  - expired URLs (2-second lifetime) and tampered signatures refused (403);
  - other tenants answered 404;
  - uploads on the timeline;
  - exports holding exactly the tenant's incidents, with formulas neutralized, filters, roles, the export rate limit (429 with `Retry-After`) and URL expiry;
  - a storage outage giving 503 with nothing recorded.
- **`pnpm stack:verify`** runs one real export in compose and downloads it from the host, through the public endpoint. The URL without its signature is refused.
