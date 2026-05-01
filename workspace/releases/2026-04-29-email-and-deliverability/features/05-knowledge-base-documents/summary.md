# Summary — feature 05-knowledge-base-documents

**Feature:** Knowledge base — document upload (PDF / DOCX / TXT / MD) with review-before-save
**Release:** 2026-04-29-email-and-deliverability
**Completed:** 2026-05-02T00:15:00Z
**Branch (now merged):** feature/05-knowledge-base-documents → main (merge commit `5c15eeb`)

## Goal

Extend KB ingestion beyond URL-only inputs to accept PDF / DOCX / TXT / MD
uploads. Activate the existing `services/markitdown` Python sidecar
(already running on :51080) for PDF + DOCX extraction; bypass it for
plain text formats (the sidecar allowlist is PDF/DOCX/HTML only). Render
extracted sections with a tickbox per section so the founder confirms
what enters the live KB. Tag every chunk with source provenance for
hallucination-log traceability. Surface in onboarding step-3 + settings.

## Tasks

| # | Task | Commit |
|---|------|--------|
| 1 | api-extract-and-commit-endpoints (markitdown client, two endpoints, Prisma migration) | `78d5698` |
| 2 | web-document-upload-component-and-review-ui (shared components + client) | `1959c20` |
| 3 | web-wire-into-onboarding-and-settings + TXT/MD bypass | `10cebc0` |

## Success criteria — passed

All 8 criteria pass per `verification.md`. Two minor warnings:
1. **Settings KB list resets on refresh** — feature ships with upload UI,
   but the persistent `GET /sources` listing is not wired (placeholder
   "coming soon" caption acknowledges deletion is deferred).
2. **Integration test covers PDF only**, not DOCX. Same code path exercises
   both; the explicit DOCX assertion is a follow-up.

## Files changed

21 files between branch_point `b308aa7` and merge tip `10cebc0`:

- 5 backend files (markitdown client, DTOs, KB controller + service updates, integration test)
- 1 Prisma schema + 1 migration SQL
- 4 frontend files (DocumentUpload + ExtractionReview components + tests)
- 1 frontend client (`kb-upload-client.ts`)
- 1 wizard-state extension
- 2 page wires (onboarding step-3 + projects/settings)
- 2 page tests (step-3 + settings)
- 4 workspace files (plan.md, feature.yaml updates)

## Verification artifact

See `verification.md` in this directory for the full criterion-by-criterion
audit.

## TXT/MD bypass note

The markitdown sidecar's allowlist is PDF / DOCX / HTML — TXT and MD are
not supported. Task 3 added a server-side bypass: when the upload's MIME
is `text/plain` or `text/markdown` (or `application/octet-stream` with a
`.txt` / `.md` extension), the API reads the buffer directly as UTF-8 and
skips the markitdown round-trip entirely. Section parsing then runs on
the raw markdown using the same `## ` heading split. New unit test asserts
markitdown is NOT invoked for `text/plain`.

## Stash note

A `git stash` named `pre-feature-05-merge: tunnel + api + shared WIP` was
taken on main before merge. Pop and reconcile manually:

```bash
git stash pop
# expect zero conflicts — feature 05 didn't touch any of the WIP files
```

## Out of scope (deferred)

- File-sourced KB list + delete UI in settings
- Original-file persistence (S3 / Postgres bytea)
- XLSX / PPTX / image OCR
- Auto-refresh of file content
- KB versioning
- Per-project total-size cap enforcement
- Markitdown sidecar TXT/MD support (the bypass renders this unnecessary)
