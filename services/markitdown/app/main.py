"""
Markitdown extraction sidecar — FastAPI application.

Exposes two endpoints:
  GET  /healthz      — liveness probe; returns {"status": "ok"}.
  POST /extract      — multipart: file (bytes) + mime_type (str) + optional filename (str).
                       Returns {"markdown": "...", "mime_type": "...", "byteCount": <int>}.

Body size cap:
  Starlette's multipart parser is configured to accept individual parts up to 10 MB
  (MAX_PART_SIZE_BYTES). This provides headroom above the api's KB_FETCH_MAX_BYTES
  default of 5 MB (5 MB body + multipart envelope overhead).
  Adjust via the MAX_PART_SIZE_BYTES constant if KB_FETCH_MAX_BYTES changes.

No outbound URL fetches are performed inside the sidecar (v1).
The calling service (services/api) owns SSRF guard and URL resolution.
"""

from __future__ import annotations

from fastapi import FastAPI, File, Form, Request, UploadFile
from fastapi.responses import JSONResponse

from app.extract import SUPPORTED_MIME_TYPES, _normalise_mime, extract_markdown

# Maximum allowed size for any individual multipart part (10 MB).
# Starlette's default is ~1 MB which is too small for our 5 MB KB fetch limit.
MAX_PART_SIZE_BYTES = 10 * 1024 * 1024  # 10 MB

app = FastAPI(title="markitdown-sidecar", version="1.0.0")


@app.get("/healthz")
async def healthz() -> dict[str, str]:
    """Liveness probe. Returns 200 + {"status": "ok"}."""
    return {"status": "ok"}


@app.post("/extract")
async def extract(
    request: Request,
    file: UploadFile = File(...),
    mime_type: str = Form(...),
    filename: str = Form(default=""),
) -> JSONResponse:
    """Extract Markdown from an uploaded file.

    Multipart fields:
      file      — binary file content (required)
      mime_type — MIME type string, e.g. "application/pdf" (required)
      filename  — original filename, used as a hint to markitdown (optional)

    Success (200):
      {"markdown": "<extracted markdown>", "mime_type": "<normalised mime>", "byteCount": <int>}

    Error (400):
      {"code": "unsupported_mime" | "empty_payload" | "extraction_failed", "message": "..."}
    """
    normalised_mime = _normalise_mime(mime_type)

    # --- 1. Validate MIME type early (before reading bytes) ---
    if normalised_mime not in SUPPORTED_MIME_TYPES:
        supported = ", ".join(sorted(SUPPORTED_MIME_TYPES))
        return JSONResponse(
            status_code=400,
            content={
                "code": "unsupported_mime",
                "message": (
                    f"MIME type '{normalised_mime}' is not supported. "
                    f"Supported types: {supported}"
                ),
            },
        )

    # --- 2. Read file bytes (honour per-part size cap) ---
    data = await file.read(MAX_PART_SIZE_BYTES + 1)

    # --- 3. Reject empty payloads ---
    if len(data) == 0:
        return JSONResponse(
            status_code=400,
            content={
                "code": "empty_payload",
                "message": "Uploaded file is empty (zero bytes received).",
            },
        )

    byte_count = len(data)

    # --- 4. Extract Markdown (with timeout) ---
    try:
        markdown = await extract_markdown(data, normalised_mime, filename or file.filename or "")
    except TimeoutError:
        return JSONResponse(
            status_code=400,
            content={
                "code": "extraction_failed",
                "message": (
                    "Extraction timed out. The file may be malformed or too complex to process."
                ),
            },
        )
    except Exception as exc:  # noqa: BLE001
        return JSONResponse(
            status_code=400,
            content={
                "code": "extraction_failed",
                "message": f"Extraction failed: {exc}",
            },
        )

    # --- 5. Reject empty markdown output ---
    if not markdown.strip():
        return JSONResponse(
            status_code=400,
            content={
                "code": "extraction_failed",
                "message": "Extraction produced no text. The file may be empty or unreadable.",
            },
        )

    return JSONResponse(
        status_code=200,
        content={
            "markdown": markdown,
            "mime_type": normalised_mime,
            "byteCount": byte_count,
        },
    )
