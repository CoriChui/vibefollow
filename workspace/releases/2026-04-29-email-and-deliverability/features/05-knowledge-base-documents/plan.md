# Plan — feature 05-knowledge-base-documents

**Feature:** Knowledge base — document upload (PDF / DOCX / TXT / MD) with review-before-save
**Release:** 2026-04-29-email-and-deliverability
**Generated:** 2026-05-01T19:35:00Z
**Plan model:** opus (orchestrator-written)
**Worktree:** `../.ai-followups-worktrees/05-knowledge-base-documents`
**Branch:** `feature/05-knowledge-base-documents`
**branch_point:** `b308aa701d69d7193aa9b4556535d0b8fe809985`

## Source of truth

The locked design decisions (already encoded in `feature.yaml`):

- **Formats**: PDF / DOCX / TXT / MD only. XLSX, PPTX, images explicitly rejected at both client and server boundaries.
- **Storage**: extracted markdown only (via `services/markitdown` sidecar at `:51080`); original binary discarded.
- **Review-before-save**: tickbox per extracted section. Same UX pattern as the homepage auto-import "review tariffs/features" screen.
- **Provenance**: every chunk created from a file upload tags `source_kind=file`, `source_filename`, `ingested_at`.
- **Surface**: onboarding step-3 + projects/settings (shared component).
- **Size cap**: 25 MB per file.

## Decomposition summary

3 tasks, strictly sequential — backend foundation must land before the frontend can consume it:

```
1. api-extract-and-commit-endpoints
   └─► 2. web-document-upload-component-and-review-ui
         └─► 3. web-wire-into-onboarding-and-settings
```

```yaml
# plan output
tasks:
  - id: api-extract-and-commit-endpoints
    title: "API: file upload → markitdown → review payload; commit endpoint writes selected sections as KB chunks"
    description: |
      Build the backend half of the feature. Two new endpoints under
      `services/api/src/modules/knowledge-base/`:

      ── `POST /api/projects/:projectId/knowledge/sources/file/extract` ──
      Multipart upload (multer or @nestjs/platform-express FileInterceptor).
      Validate:
        - file size ≤ 25 MB (multipart limit)
        - MIME type ∈ {application/pdf, application/vnd.openxmlformats-officedocument.wordprocessingml.document, text/plain, text/markdown}
        - file extension matches MIME (defense in depth — some browsers
          send mismatched MIMEs)
      Reject XLSX (.xlsx / spreadsheetml), PPTX (.pptx / presentationml),
      images (image/*), and anything else with 400 + clear error code.

      On valid upload:
        1. POST file to markitdown sidecar at
           `http://markitdown:${MARKITDOWN_PORT}/convert` (env var; default
           51080) — read existing `services/markitdown/` README or its
           `__main__.py` to confirm the actual route. The sidecar likely
           returns markdown text.
        2. Parse the returned markdown into "sections" — split on top-level
           headings (## or H2 equivalents). Fall back to fixed-size 800-token
           chunks if the document has no headings (raw TXT, headless PDF).
        3. Return JSON to the client:
           {
             "extractionId": "<short ID; not persisted yet>",
             "filename": "<original-name.pdf>",
             "sections": [
               { "id": "sec-0", "heading": "Pricing", "preview": "<first 200 chars>", "fullText": "<full chunk text>", "tokenCount": 412 },
               ...
             ],
             "totalTokens": 3200
           }
      The extractionId is a short opaque string the server uses to
      correlate the commit call. The full extraction payload is held
      in-memory or in Redis with a short TTL (10 minutes) — DO NOT
      write to Postgres yet.

      ── `POST /api/projects/:projectId/knowledge/sources/file/commit` ──
      Body: { extractionId, selectedSectionIds: ["sec-0", "sec-2", ...] }
      For each selected section:
        1. Generate embedding via the existing OpenAI ada-002 client.
        2. Insert into `knowledge_chunks` with the new provenance fields
           (see Prisma changes below).
      Return: { sourcesCreated: 1, chunksCreated: <N>, source: { ... } }

      ── Prisma changes ──
      `services/api/prisma/schema.prisma`:
      - Add to KnowledgeChunk model:
          sourceKind     KnowledgeSourceKind  @default(URL) @map("source_kind")
          sourceFilename String?              @map("source_filename")
          ingestedAt     DateTime             @default(now()) @map("ingested_at") @db.Timestamptz(6)
          sourceSectionHeading String?        @map("source_section_heading")
      - Add enum:
          enum KnowledgeSourceKind { URL, FILE, TEXT } // TEXT for the existing pasted-text case
      Generate migration: `pnpm --filter @ai-revenue-manager/api prisma migrate dev --name kb-document-source-tracking`

      ── Existing URL-source endpoints UNCHANGED ──
      Search for the existing knowledge-base controller and service.
      Do NOT touch the URL ingestion path. New endpoints live in the
      same module but as separate methods.

      ── Markitdown sidecar contract ──
      Read `docker-compose.yml` to confirm the markitdown service name
      is `markitdown` and the port (51080 host → some container port).
      In production the API talks to the sidecar via the docker network
      hostname, in dev via localhost. Use an env var `MARKITDOWN_URL`
      (default `http://localhost:51080` in dev).
      If the sidecar's HTTP API is undocumented, READ the Python source
      under `services/markitdown/` to find the route. If there isn't one,
      stop and surface — adding a Python HTTP server is out of scope.

      ── Tests ──
      - Integration test that uploads a small fixture PDF (e.g. one-page
        markdown-with-headings rendered to PDF), asserts the extract
        response shape, then commits 2 of 3 sections and verifies
        knowledge_chunks rows have sourceKind=FILE + the right filename.
      - Unit test for MIME validation: XLSX rejected with 400.
      - Unit test for size cap: 26 MB upload rejected with 413.
    files:
      - services/api/src/modules/knowledge-base/knowledge-base.controller.ts
      - services/api/src/modules/knowledge-base/knowledge-base.service.ts
      - services/api/src/modules/knowledge-base/dto/extract-file.dto.ts
      - services/api/src/modules/knowledge-base/dto/commit-file.dto.ts
      - services/api/src/modules/knowledge-base/markitdown-client.service.ts
      - services/api/prisma/schema.prisma
      - 'services/api/prisma/migrations/<timestamp>_kb_document_source_tracking/migration.sql'
      - services/api/test/knowledge-base-document.int-spec.ts
    depends_on: []
    verification: |
      - `pnpm --filter @ai-revenue-manager/api lint && check-types && test` exit 0.
      - Migration applies cleanly against a fresh DB.
      - Extract endpoint returns sections array for a sample PDF; commit
        endpoint creates the right number of chunks in knowledge_chunks
        with sourceKind=FILE.
      - XLSX upload rejected with 400; > 25 MB upload rejected with 413.
    test_spec: |
      - knowledge-base-document.int-spec.ts: round trip with PDF fixture
        (extract → commit-with-selection → DB row count + provenance fields).
      - dto unit tests for the validators.
    intake_ref: "feature.yaml goal + 8 success criteria"
    constraints:
      - "Original binary file is NOT persisted — discard after markitdown extracts."
      - "Format whitelist enforced server-side via MIME validation; client-side accept attribute is convenience only."
      - "No changes to the existing URL-source ingestion path."

  - id: web-document-upload-component-and-review-ui
    title: "Web: <DocumentUpload> + <ExtractionReview> shared components with tickbox commit"
    description: |
      Build the reusable frontend pair that consumes the API endpoints.

      ── apps/web/src/components/knowledge-base/document-upload.tsx (NEW) ──
      Drag-and-drop zone + traditional file input fallback.
      Props:
        - projectId: string
        - onExtracted: (extraction: ExtractionResult) => void
        - disabled?: boolean
      Visual:
        - bg-cream border-1.5 border-dashed border-line-strong rounded-card
        - hover:border-charcoal hover:bg-cream-warm
        - drag-over: border-orange bg-orange/5
        - Centered: mustard "+" icon (size-12), Fraunces 18px "Drop a PDF, DOCX, TXT, or MD" + smaller "or click to browse" charcoal-soft text + "Max 25 MB" mono caption
        - Error state: rust border + rust text under the zone for "File too large", "Wrong format", "Extraction failed"
      Behavior:
        - Accept: ".pdf,.docx,.txt,.md"
        - On select / drop: validate size (≤ 25 MB) client-side; if OK, POST to `/api/projects/:projectId/knowledge/sources/file/extract` as multipart
        - While extracting, show the AtomMark spinner (the recently fixed one — `<AtomMark size={64} animated />`) in place of the drop-zone, with cycling caption ('Reading the document…', 'Finding sections…', 'Extracting text…', 'Almost there…') — same pattern as step-2 site-read. Lift IMPORT_CAPTIONS into a shared hook or duplicate a small array; either is fine.
        - On success: call onExtracted(extraction); the parent renders <ExtractionReview>.

      ── apps/web/src/components/knowledge-base/extraction-review.tsx (NEW) ──
      Props:
        - extraction: ExtractionResult
        - projectId: string
        - onCommitted: (result: CommitResult) => void
        - onCancel: () => void
      Visual:
        - Header: filename + token count + "Pick the sections you want in the knowledge base" caption
        - Body: list of <ReviewSection> rows, each with:
          - <Checkbox accent-orange checked={selected[id]} />
          - Heading (Fraunces 16px) + first 200 chars preview (charcoal-soft 13px)
          - "Show full text" expand button → reveals fullText in a code-style block
          - Token count (mono, right-aligned)
        - Footer: "X of Y sections selected · Z tokens" + Cancel button + orange "Commit to KB" button
      Behavior:
        - All sections start CHECKED by default (founder opts out of bad ones, not in to good ones — fewer clicks for the common case)
        - Commit button POSTs to `/api/projects/:projectId/knowledge/sources/file/commit` with selected IDs
        - On success: onCommitted(result)
        - On error: rust banner above the footer

      ── apps/web/src/lib/kb-upload-client.ts (NEW) ──
      Two functions: `uploadAndExtract(projectId, file): Promise<ExtractionResult>` and `commitExtraction(projectId, extractionId, selectedIds): Promise<CommitResult>`. Match the existing style of `apps/web/src/lib/onboarding-client.ts` (fetch with bearer token, parse JSON, throw on non-2xx).

      Type definitions go in this client file (or in `apps/web/src/lib/kb-upload-types.ts` — your call).

      ── Tests ──
      - document-upload.test.tsx: file too large → renders error; valid file → calls onExtracted with mocked client response.
      - extraction-review.test.tsx: all sections checked by default; unchecking + commit posts the right selectedIds; commit error renders banner.

      ── DO NOT ──
      - Wire into onboarding step-3 or settings yet — that's task 3.
      - Persist any state to localStorage in these components — they're pure UI.
    files:
      - apps/web/src/components/knowledge-base/document-upload.tsx
      - apps/web/src/components/knowledge-base/extraction-review.tsx
      - apps/web/src/components/knowledge-base/document-upload.test.tsx
      - apps/web/src/components/knowledge-base/extraction-review.test.tsx
      - apps/web/src/lib/kb-upload-client.ts
    depends_on:
      - api-extract-and-commit-endpoints
    verification: |
      - typecheck + lint pass.
      - Both component tests pass.
      - Manual smoke: render <DocumentUpload> in isolation in a throwaway
        Storybook-style harness OR just trust the unit tests; visual
        verification happens in task 3 when these wire into real pages.
    test_spec: |
      - document-upload.test: rejects > 25 MB; rejects xlsx; calls onExtracted on success.
      - extraction-review.test: default-all-checked; unchecking persists; commit-with-selection.
    intake_ref: "feature.yaml goal § 'review-before-save'"
    constraints:
      - "Components are pure — no localStorage, no router, no project-active-state. Parent owns wiring."
      - "AtomMark spinner reused from icons/atom-mark.tsx; do not duplicate the SVG."
      - "Sections checked-by-default — opt-out, not opt-in."

  - id: web-wire-into-onboarding-and-settings
    title: "Wire <DocumentUpload> + <ExtractionReview> into onboarding step-3 and projects/settings"
    description: |
      Two consumer pages, one shared component pair.

      ── apps/web/src/routes/onboarding/step-3-kb.tsx ──
      The page currently has URL/text/file UI (per the wizard plan from
      feature 02 — read the file first to confirm exactly what's there).
      Add a new section ABOVE the existing URL inputs (or wherever
      makes the cleanest visual flow):

        Eyebrow "↳ Documents"
        h3 "Upload PDFs, docs, and notes" (Fraunces 22px)
        sub "We'll extract the text and let you confirm what to keep."
        <DocumentUpload onExtracted={...}> followed by conditional
        <ExtractionReview ...> when an extraction is in flight

      State shape additions in the wizard scratch:
        scratch.uploadedFiles: Array<{ filename: string; chunksCreated: number; ingestedAt: string }>
      Each successful commit appends to this list. Show the list below
      the upload zone as a series of small "✓ filename.pdf · 14 chunks" rows.
      No upload limit at the page level — the per-file 25 MB and any
      future per-project storage cap live elsewhere.

      KEEP all existing URL-add and text-paste UI in place. The whole
      point is multi-source ingestion; document upload is additive.

      ── apps/web/src/routes/projects/settings.tsx ──
      Find the existing Knowledge Base section (or add one if it doesn't
      exist yet — the settings page might not surface KB management today).
      Render:
        SettingsSection eyebrow="Knowledge base" title="Source documents"
          - Existing URL sources (if any UI exists) stays as-is
          - <DocumentUpload> + <ExtractionReview> in the same layout as
            onboarding
          - List of already-uploaded sources with delete affordance
            (delete chunks from KB; not in this feature scope, but the
             UI placeholder + "deleting from KB requires re-running
             ingestion" hint should be there)

      You can defer the delete UI to a future feature if it's tricky —
      the requirement is that the founder can ADD documents from
      settings. Listing + deletion can be a follow-up.

      ── Tests ──
      Update `step-3-kb.test.tsx` to assert the upload zone is present
      and that uploading a mocked file flows into review + commit.
      Update or add `settings.test.tsx` coverage for the upload entry.
      Use Testing Library role/text queries; mock the kb-upload-client.

      ── Final smoke ──
      Run `pnpm --filter @ai-revenue-manager/web build` to confirm no
      bundle-time errors. Boot dev server and click through:
        1. Onboarding → step-3 → upload a sample PDF → review page →
           commit → see the success row.
        2. Settings → KB section → upload a sample DOCX → review →
           commit → see the success row.
    files:
      - apps/web/src/routes/onboarding/step-3-kb.tsx
      - apps/web/src/routes/onboarding/step-3-kb.test.tsx
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/routes/projects/settings.test.tsx
    depends_on:
      - web-document-upload-component-and-review-ui
    verification: |
      - All three: lint, check-types, test exit 0.
      - Manual click-through both consumer pages, both formats
        (PDF + DOCX), both commit succeeds and the file appears in the
        uploaded list.
    test_spec: |
      - step-3-kb.test: mock upload → assert review renders → commit → assert success row appears.
      - settings.test: same flow from the settings entry point.
    intake_ref: "feature.yaml § 'Surface'"
    constraints:
      - "Existing URL / text-paste UI on step-3 stays — document upload is additive."
      - "Wizard scratch state grows by one field (uploadedFiles); don't refactor the existing scratch shape."
```

## Lint and test commands

```yaml
lint_commands:
  - pnpm --filter @ai-revenue-manager/web lint
  - pnpm --filter @ai-revenue-manager/web check-types
  - pnpm --filter @ai-revenue-manager/api lint
  - pnpm --filter @ai-revenue-manager/api check-types
test_commands:
  - pnpm --filter @ai-revenue-manager/web test
  - pnpm --filter @ai-revenue-manager/api test
```

## Risks

- **Markitdown sidecar contract is not documented.** Read `services/markitdown/` Python source first; if there's no HTTP API, the feature blocks until one's added. Surface immediately.
- **Prisma migration on a Postgres with existing knowledge_chunks rows**: the new column `source_kind` defaults to URL — existing rows correctly classify themselves as the URL pre-feature default. No data loss.
- **Browser MIME inconsistency**: macOS Safari sometimes sends `application/octet-stream` for DOCX. Server validation should fall back to file extension when MIME is generic.
- **Memory cost of in-memory extraction cache**: 10-minute TTL × 25 MB max × concurrent founders = bounded. If extraction grows we'll Redis-back it; for MVP, in-process Map is fine.

## Out of scope (for clarity)

- XLSX, PPTX, image OCR (explicitly excluded)
- Original-file persistence (S3 / bytea — defer)
- KB chunk deletion UI in settings (placeholder OK; full delete is a follow-up)
- Auto-refresh of file content (founder reuploads to update)
- KB versioning
- Per-project total-size cap (metering tracks it; enforcement deferred)
