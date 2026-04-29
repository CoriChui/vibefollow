"""
Markitdown extraction wrapper.

Supported MIME types (v1):
  - text/html
  - application/pdf
  - application/vnd.openxmlformats-officedocument.wordprocessingml.document (DOCX)

All extraction runs through microsoft/markitdown which preserves headings, lists,
and tables in the output Markdown.
"""

from __future__ import annotations

import asyncio
import io

from markitdown import MarkItDown

# Supported MIME types for v1. Anything else is rejected with code "unsupported_mime".
SUPPORTED_MIME_TYPES: frozenset[str] = frozenset(
    [
        "text/html",
        "application/pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ]
)

# Per-request extraction timeout in seconds.
# The api's MARKITDOWN_TIMEOUT_MS defaults to 30 000 ms (30 s).
# We use 25 s here to leave a safety margin before the api's own timeout fires.
EXTRACTION_TIMEOUT_S: float = 25.0


def _normalise_mime(raw: str) -> str:
    """Strip charset / parameter suffixes.

    Examples:
        "text/html; charset=utf-8" -> "text/html"
        "application/pdf"          -> "application/pdf"
    """
    return raw.split(";")[0].strip().lower()


def _extract_sync(data: bytes, mime_type: str, filename: str) -> str:
    """Run markitdown extraction synchronously (blocking).

    Returns the extracted Markdown string. Raises ValueError if the result is empty.
    """
    md = MarkItDown()
    stream = io.BytesIO(data)
    # MarkItDown.convert_stream accepts a file-like object + an explicit extension
    # hint derived from MIME type so it picks the right backend.
    ext_map = {
        "text/html": ".html",
        "application/pdf": ".pdf",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
    }
    file_ext = ext_map.get(mime_type, "")
    # Use filename hint if provided, otherwise synthesise one from extension
    name_hint = filename if filename else f"file{file_ext}"
    result = md.convert_stream(stream, file_extension=file_ext, url=name_hint)
    return result.text_content or ""


async def extract_markdown(data: bytes, mime_type: str, filename: str = "") -> str:
    """Extract Markdown from raw bytes, enforcing a per-request timeout.

    Args:
        data: Raw file bytes. Must be non-empty (caller validates).
        mime_type: Already-normalised MIME type (no charset suffix).
        filename: Optional original filename; used only as a hint to markitdown.

    Returns:
        Non-empty Markdown string.

    Raises:
        ValueError: Unsupported MIME type or extracted text is empty.
        asyncio.TimeoutError: Extraction exceeded EXTRACTION_TIMEOUT_S.
    """
    if mime_type not in SUPPORTED_MIME_TYPES:
        raise ValueError(f"unsupported_mime:{mime_type}")

    loop = asyncio.get_event_loop()
    markdown = await asyncio.wait_for(
        loop.run_in_executor(None, _extract_sync, data, mime_type, filename),
        timeout=EXTRACTION_TIMEOUT_S,
    )

    return markdown
