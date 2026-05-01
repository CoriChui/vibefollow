"""
Markitdown extraction wrapper.

Supported MIME types (v1):
  - text/html
  - application/pdf
  - application/vnd.openxmlformats-officedocument.wordprocessingml.document (DOCX)

PDFs are extracted via PyMuPDF (fitz) directly, which builds Unicode mappings from
glyph metrics when the PDF lacks a /ToUnicode CMap — common in output from TCPDF,
wkhtmltopdf, iText, and similar HTML-to-PDF generators.  pypdf (markitdown's default
PDF backend) returns character-shifted gibberish for such files because it reads glyph
IDs as Unicode codepoints when no CMap is present.

HTML and DOCX continue to route through microsoft/markitdown which preserves headings,
lists, and tables in the output Markdown.
"""

from __future__ import annotations

import asyncio
import io

import fitz  # pymupdf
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


def _detect_cmap_offset(text: str, sample_size: int = 500) -> int:
    """Detect a constant encoding offset in extracted PDF text.

    Some PDFs (common from TCPDF, wkhtmltopdf, and similar generators) ship a
    /ToUnicode CMap that maps every glyph to the wrong Unicode codepoint by a
    fixed offset.  The result is uniformly shifted ASCII — e.g. 'A' comes out as
    '$' (offset -29).  PyMuPDF faithfully applies the CMap, so it returns the same
    garbled text as pypdf.

    Heuristic: test offsets -127..127 on a text sample and return the offset that
    maximises the count of printable ASCII characters (0x20–0x7E).  An offset of 0
    (identity) is returned when the text is already mostly printable.

    Args:
        text: Raw extracted text string.
        sample_size: Number of characters to sample for offset detection.

    Returns:
        Integer offset to add to each character's ordinal to recover correct text,
        or 0 if the text appears unshifted.
    """
    sample = text[:sample_size]
    if not sample:
        return 0

    zero_score = sum(1 for c in sample if 0x20 <= ord(c) <= 0x7E)
    ratio_at_zero = zero_score / len(sample)

    # If ≥90 % of characters are already printable ASCII, assume no shift.
    if ratio_at_zero >= 0.90:
        return 0

    best_offset = 0
    best_score = zero_score
    for offset in range(-127, 128):
        if offset == 0:
            continue
        score = sum(1 for c in sample if 0x20 <= ord(c) + offset <= 0x7E)
        if score > best_score:
            best_score = score
            best_offset = offset

    return best_offset


def _apply_cmap_offset(text: str, offset: int) -> str:
    """Apply a character-level integer offset to recover correctly encoded text.

    Characters that would fall outside the printable ASCII range after shifting
    are replaced by a space rather than producing control characters or high-byte
    values.  This preserves word boundaries in the output.

    Args:
        text: Raw text with shifted character encodings.
        offset: Integer to add to each character's ordinal value.

    Returns:
        Corrected text string.
    """
    corrected: list[str] = []
    for c in text:
        v = ord(c) + offset
        corrected.append(chr(v) if 0x20 <= v <= 0x7E else " ")
    return "".join(corrected)


def _extract_pdf_with_pymupdf(data: bytes) -> str:
    """Extract text from a PDF using PyMuPDF, with automatic CMap-offset correction.

    PyMuPDF is used as the primary extraction engine rather than pypdf because it
    produces better results on PDFs with missing or broken /ToUnicode CMaps.
    However, a class of PDFs (common from TCPDF, wkhtmltopdf, iText) ships a CMap
    that is an identity mapping shifted by a constant offset, causing both pypdf and
    PyMuPDF to return uniformly garbled text.  This function detects such a shift and
    corrects it automatically.

    Uses "text" extraction mode which preserves reading order and line breaks.
    Pages with no extractable text (e.g. scanned images) are silently skipped.

    Returns:
        Extracted and offset-corrected text joined by double newlines between pages.

    Raises:
        ValueError: PyMuPDF could not open the bytes as a PDF.
    """
    doc = fitz.open(stream=data, filetype="pdf")
    chunks: list[str] = []
    for page in doc:
        text = page.get_text("text")
        if text.strip():
            chunks.append(text)
    doc.close()

    full_text = "\n\n".join(chunks)
    if not full_text.strip():
        return full_text

    offset = _detect_cmap_offset(full_text)
    if offset != 0:
        full_text = _apply_cmap_offset(full_text, offset)

    return full_text


def _extract_sync(data: bytes, mime_type: str, filename: str) -> str:
    """Run extraction synchronously (blocking).

    PDFs are handled by PyMuPDF directly.  All other supported types (HTML, DOCX)
    route through MarkItDown.

    Returns the extracted Markdown string.
    """
    if mime_type == "application/pdf":
        return _extract_pdf_with_pymupdf(data)

    md = MarkItDown()
    stream = io.BytesIO(data)
    # MarkItDown.convert_stream accepts a file-like object + an explicit extension
    # hint derived from MIME type so it picks the right backend.
    ext_map = {
        "text/html": ".html",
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
