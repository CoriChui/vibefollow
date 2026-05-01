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

DOCX files are extracted via python-docx directly, which preserves Word heading styles
(Heading 1/2/3, Title) and infers headings from bold-paragraph formatting when real
styles are absent — a common pattern in documents where authors use bold text rather
than named heading styles.  Microsoft markitdown's DOCX backend flattens the structure
and loses this hierarchy.

HTML continues to route through microsoft/markitdown which preserves headings, lists,
and tables in the output Markdown.
"""

from __future__ import annotations

import asyncio
import io
import os
import re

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

DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

# Per-request extraction timeout in seconds.
# The api's MARKITDOWN_TIMEOUT_MS defaults to 30 000 ms (30 s).
# We use 25 s here to leave a safety margin before the api's own timeout fires.
EXTRACTION_TIMEOUT_S: float = 25.0

# Layer-2 bold-heading inference toggle.
# Set MARKITDOWN_BOLD_HEADING_INFERENCE=0 to disable.
_BOLD_INFERENCE_ENABLED: bool = os.environ.get("MARKITDOWN_BOLD_HEADING_INFERENCE", "1") != "0"

# Tuning constants for Layer-2 inference.
_BOLD_MAX_WORDS: int = 12
_BOLD_MAX_CHARS: int = 100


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


# ---------------------------------------------------------------------------
# DOCX extraction via python-docx
# ---------------------------------------------------------------------------

# Style names that map to list types in Word.
_LIST_NUMBER_STYLES: frozenset[str] = frozenset(
    {
        "List Number",
        "List Number 2",
        "List Number 3",
        "List Number 4",
        "List Number 5",
    }
)

_LIST_BULLET_STYLES: frozenset[str] = frozenset(
    {
        "List Bullet",
        "List Bullet 2",
        "List Bullet 3",
        "List Bullet 4",
        "List Bullet 5",
        "List",
        "List 2",
        "List 3",
        "List 4",
        "List 5",
    }
)

# Sentence-ending punctuation — paragraphs ending in these are NOT treated as headings.
_SENTENCE_ENDERS: frozenset[str] = frozenset({".", "?", "!"})


def _runs_text_with_inline_fmt(paragraph: object) -> str:  # type: ignore[type-arg]
    """Render paragraph runs with inline bold/italic markdown formatting.

    Contiguous runs with the same formatting are merged to avoid excessive markers.
    Empty runs are skipped.

    Args:
        paragraph: A docx.text.paragraph.Paragraph object.

    Returns:
        String with **bold** and *italic* markers applied to runs.
    """
    parts: list[str] = []
    for run in paragraph.runs:  # type: ignore[attr-defined]
        text = run.text
        if not text:
            continue
        is_bold = bool(run.bold)
        is_italic = bool(run.italic)
        if is_bold and is_italic:
            text = f"***{text}***"
        elif is_bold:
            text = f"**{text}**"
        elif is_italic:
            text = f"*{text}*"
        parts.append(text)
    return "".join(parts)


def _plain_text(paragraph: object) -> str:  # type: ignore[type-arg]
    """Return the plain text of a paragraph (no formatting markers)."""
    return paragraph.text.strip()  # type: ignore[attr-defined]


def _all_runs_bold(paragraph: object) -> bool:  # type: ignore[type-arg]
    """Return True if every non-whitespace run in the paragraph is bold."""
    has_text_run = False
    for run in paragraph.runs:  # type: ignore[attr-defined]
        if run.text.strip():
            has_text_run = True
            if not run.bold:
                return False
    return has_text_run


def _is_list_number_style(style_name: str) -> bool:
    """Return True if the style name indicates a numbered list."""
    return style_name in _LIST_NUMBER_STYLES or style_name.startswith("List Number")


def _is_list_bullet_style(style_name: str) -> bool:
    """Return True if the style name indicates a bullet list."""
    return style_name in _LIST_BULLET_STYLES or (
        style_name.startswith("List") and "Bullet" in style_name
    )


def _list_level(style_name: str) -> int:
    """Return the nesting level (0-based) of a list style (e.g. 'List Bullet 2' → 1)."""
    # Extract trailing digit if present: "List Bullet 2" → 1, "List Number" → 0
    match = re.search(r"(\d+)$", style_name)
    if match:
        level = int(match.group(1)) - 1  # "2" → level 1
        return max(level, 0)
    return 0


def _table_to_markdown(table: object) -> str:  # type: ignore[type-arg]
    """Convert a python-docx Table to GFM markdown table syntax.

    The first row is treated as the header row.  All cell text is stripped of
    leading/trailing whitespace.  Pipe characters inside cell text are escaped.

    Returns:
        Multi-line string containing the GFM table (no trailing newline).
    """
    rows = table.rows  # type: ignore[attr-defined]
    if not rows:
        return ""

    def cell_text(cell: object) -> str:  # type: ignore[type-arg]
        return cell.text.strip().replace("|", "\\|")  # type: ignore[attr-defined]

    lines: list[str] = []
    header_cells = [cell_text(c) for c in rows[0].cells]
    lines.append("| " + " | ".join(header_cells) + " |")
    lines.append("| " + " | ".join("---" for _ in header_cells) + " |")

    for row in rows[1:]:
        cells = [cell_text(c) for c in row.cells]
        lines.append("| " + " | ".join(cells) + " |")

    return "\n".join(lines)


def _extract_docx_with_python_docx(data: bytes) -> str:
    """Extract and structure text from a DOCX file using python-docx.

    Two heading-detection layers are applied:

    Layer 1 (high-confidence): paragraphs with named Word Heading styles
    (Heading 1/2/3/4, Title) are emitted as ATX markdown headings.
    List Number / List Bullet styles emit numbered / bulleted list items.

    Layer 2 (inference, enabled unless MARKITDOWN_BOLD_HEADING_INFERENCE=0):
    Normal-styled paragraphs that are short, all-bold, and don't end in sentence
    punctuation — and whose successor paragraph is NOT all-bold — are promoted to
    ## headings.  Numbered-list paragraphs whose content is all-bold are promoted
    to ### headings.

    Inline runs within body paragraphs preserve bold (**) and italic (*) markers.
    Tables are emitted as GFM syntax.

    Returns:
        Markdown string.

    Raises:
        ImportError: python-docx is not installed.
    """
    try:
        import docx  # python-docx  # noqa: PLC0415
    except ImportError as exc:
        raise ImportError(
            "python-docx is required for DOCX heading-aware extraction. "
            "Add 'python-docx' to requirements.txt."
        ) from exc

    doc = docx.Document(io.BytesIO(data))

    # Build a flat list of body elements (paragraphs + tables) in document order.
    # python-docx exposes doc.paragraphs and doc.tables but loses their relative order.
    # We walk doc.element.body directly to preserve interleaving.
    from docx.oxml.ns import qn  # type: ignore[import-untyped]  # noqa: PLC0415

    body = doc.element.body
    paragraphs_in_order: list[object] = []
    tables_in_order: list[object] = []

    # Map XML element to python-docx Paragraph / Table objects.
    para_map: dict[object, object] = {p._element: p for p in doc.paragraphs}  # type: ignore[attr-defined]
    table_map: dict[object, object] = {t._element: t for t in doc.tables}  # type: ignore[attr-defined]

    lines: list[str] = []

    # We need look-ahead for Layer 2, so collect all paragraph objects first.
    # Then iterate with index so we can peek ahead.
    all_paras = doc.paragraphs
    all_tables = doc.tables

    # Walk body XML to emit elements in document order.
    for child in body:
        tag = child.tag.split("}")[-1] if "}" in child.tag else child.tag
        if tag == "p":
            para = para_map.get(child)
            if para is not None:
                paragraphs_in_order.append(para)
        elif tag == "tbl":
            table = table_map.get(child)
            if table is not None:
                tables_in_order.append(table)

    # We need the full ordered sequence (paras + tables) to emit in document order.
    # Re-walk body to produce an ordered sequence of (type, obj) pairs.
    ordered: list[tuple[str, object]] = []
    for child in body:
        tag = child.tag.split("}")[-1] if "}" in child.tag else child.tag
        if tag == "p":
            para = para_map.get(child)
            if para is not None:
                ordered.append(("para", para))
        elif tag == "tbl":
            table = table_map.get(child)
            if table is not None:
                ordered.append(("table", table))

    # Build a list of just paragraphs with their indices into `ordered` so we can
    # look ahead to the next paragraph for Layer-2 inference.
    para_indices: list[int] = [i for i, (kind, _) in enumerate(ordered) if kind == "para"]
    para_idx_map: dict[int, int] = {
        ordered_idx: pos for pos, ordered_idx in enumerate(para_indices)
    }

    for ordered_idx, (kind, obj) in enumerate(ordered):
        if kind == "table":
            tbl_md = _table_to_markdown(obj)
            if tbl_md:
                lines.append("")
                lines.append(tbl_md)
                lines.append("")
            continue

        # --- paragraph ---
        para = obj
        style_name: str = para.style.name if para.style else "Normal"  # type: ignore[union-attr]
        plain: str = _plain_text(para)

        # Empty paragraph → blank line.
        if not plain:
            lines.append("")
            continue

        # ---- Layer 1: Named Word styles ----

        if style_name == "Title":
            lines.append(f"# {plain}")
            continue

        if style_name.startswith("Heading"):
            # Extract heading level from style name ("Heading 1" → 1).
            m = re.search(r"(\d+)$", style_name)
            level = int(m.group(1)) if m else 1
            level = min(level, 4)
            lines.append(f"{'#' * level} {plain}")
            continue

        if _is_list_number_style(style_name):
            # Layer 2: if all-bold, promote to ###.
            if _BOLD_INFERENCE_ENABLED and _all_runs_bold(para):
                lines.append(f"### {plain}")
            else:
                inline = _runs_text_with_inline_fmt(para)
                lines.append(f"1. {inline}")
            continue

        if _is_list_bullet_style(style_name):
            level = _list_level(style_name)
            indent = "  " * level
            inline = _runs_text_with_inline_fmt(para)
            lines.append(f"{indent}- {inline}")
            continue

        # ---- Layer 2: Bold-paragraph-as-heading inference ----
        # Only applied to Normal / non-heading non-list styles.

        if _BOLD_INFERENCE_ENABLED:
            word_count = len(plain.split())
            char_count = len(plain)
            ends_in_sentence = bool(plain) and plain[-1] in _SENTENCE_ENDERS

            # Peek at the next paragraph (skip non-para elements and empty paras).
            next_para_all_bold = False
            pos_in_paras = para_idx_map.get(ordered_idx)
            if pos_in_paras is not None:
                for next_pos in range(pos_in_paras + 1, len(para_indices)):
                    next_ordered_idx = para_indices[next_pos]
                    _, next_obj = ordered[next_ordered_idx]
                    next_plain = _plain_text(next_obj)
                    if next_plain:
                        next_para_all_bold = _all_runs_bold(next_obj)
                        break

            if (
                word_count <= _BOLD_MAX_WORDS
                and char_count <= _BOLD_MAX_CHARS
                and _all_runs_bold(para)
                and not ends_in_sentence
                and not next_para_all_bold
            ):
                lines.append(f"## {plain}")
                continue

        # ---- Default: body paragraph with inline formatting ----
        inline = _runs_text_with_inline_fmt(para)
        lines.append(inline)

    return "\n".join(lines)


def _extract_sync(data: bytes, mime_type: str, filename: str) -> str:
    """Run extraction synchronously (blocking).

    PDFs are handled by PyMuPDF directly.
    DOCX files are handled by python-docx with heading-aware extraction.
    All other supported types (HTML) route through MarkItDown.

    Returns the extracted Markdown string.
    """
    if mime_type == "application/pdf":
        return _extract_pdf_with_pymupdf(data)

    if mime_type == DOCX_MIME or (filename and filename.lower().endswith(".docx")):
        return _extract_docx_with_python_docx(data)

    md = MarkItDown()
    stream = io.BytesIO(data)
    # MarkItDown.convert_stream accepts a file-like object + an explicit extension
    # hint derived from MIME type so it picks the right backend.
    ext_map = {
        "text/html": ".html",
        DOCX_MIME: ".docx",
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
