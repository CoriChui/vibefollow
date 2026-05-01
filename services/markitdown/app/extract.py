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
from collections import Counter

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

# PDF heading inference toggle.
# Set MARKITDOWN_PDF_HEADING_INFERENCE=0 to disable font/bold-based heading detection
# and emit plain paragraphs the same way the old code did.
_PDF_HEADING_INFERENCE_ENABLED: bool = (
    os.environ.get("MARKITDOWN_PDF_HEADING_INFERENCE", "1") != "0"
)

# Tuning constants for Layer-2 inference.
_BOLD_MAX_WORDS: int = 12
_BOLD_MAX_CHARS: int = 100

# PyMuPDF bold flag: bit 4 (value 16) indicates bold.
_FITZ_BOLD_FLAG: int = 16

# Printable ASCII range used for the "already printable" guard.
_PRINTABLE_ASCII: frozenset[int] = frozenset(range(0x20, 0x7F))


def _normalise_mime(raw: str) -> str:
    """Strip charset / parameter suffixes.

    Examples:
        "text/html; charset=utf-8" -> "text/html"
        "application/pdf"          -> "application/pdf"
    """
    return raw.split(";")[0].strip().lower()


# ---------------------------------------------------------------------------
# CMap offset detection — single-range (legacy, kept for reference)
# ---------------------------------------------------------------------------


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


# ---------------------------------------------------------------------------
# CMap offset detection — multi-offset with per-char override (Fix 1)
# ---------------------------------------------------------------------------


def _detect_cmap_offset_dominant(text: str, sample_size: int = 2000) -> int:
    """Find the dominant CMap offset using only non-printable source chars.

    By restricting to source characters outside the printable ASCII range
    (0x20-0x7E), we avoid confusing "already-correct" printable chars with
    "shifted" printable chars.  Control characters (< 0x20) and high-byte
    characters (> 0x7E) are unambiguously shifted — if they map cleanly to
    printable ASCII at some offset, that offset is the dominant one.

    Args:
        text: Raw extracted text.
        sample_size: Characters to sample.

    Returns:
        Best offset, or 0 if no candidate clears the 10% confidence bar.
    """
    sample = text[:sample_size]
    if not sample:
        return 0

    # Only use characters outside printable ASCII as evidence.
    candidates = [c for c in sample if ord(c) not in _PRINTABLE_ASCII and ord(c) != 0x0A and ord(c) != 0x0D]
    if not candidates:
        return 0

    best_offset = 0
    best_count = 0
    for offset in range(-127, 128):
        if offset == 0:
            continue
        count = sum(1 for c in candidates if 0x20 <= ord(c) + offset <= 0x7E)
        if count > best_count:
            best_count = count
            best_offset = offset

    if best_count / len(candidates) < 0.1:
        return 0

    return best_offset


def _build_per_char_offsets(
    text: str,
    dominant_offset: int,
    sample_size: int = 4000,
) -> dict[int, int]:
    """Build a per-codepoint override table for printable ASCII source chars
    that the dominant offset maps incorrectly.

    Some PDFs (especially from TCPDF / wkhtmltopdf) subset fonts map a
    PRINTABLE ASCII source char to a glyph that means something completely
    different.  The canonical example: glyph codepoint 0x20 (which looks like
    a space) is used for the apostrophe glyph — so in the raw extracted text
    0x20 appears where apostrophes should be, and the dominant offset (which
    was detected from control/non-printable chars) maps 0x20 to the WRONG
    printable char.

    Detection strategy (conservative — avoids false positives):

    1. Confirm this is a "space-remapped" PDF: a non-printable control char
       (not 0x0A/0x0D) must exist that maps to ASCII space (0x20) under the
       dominant offset AND appear ≥ 5 times.  This confirms that 0x20 is NOT
       the real space in the encoding.

    2. If confirmed, scan every printable source char that appears ≥ 3 times.
       For those where the dominant offset maps to a "weird" result (not a
       letter/digit/common-English-punct/space), find the smallest-absolute-
       value alternative offset that maps to a natural printable target.

    3. Return {source_codepoint: override_offset}.  No entry = use dominant.

    Structural chars (0x0A, 0x0D) are never overridden.

    Args:
        text: Raw extracted text.
        dominant_offset: The dominant offset already detected.
        sample_size: Characters to sample.

    Returns:
        Dict mapping source codepoint -> override offset.
    """
    from collections import Counter  # noqa: PLC0415

    sample = text[:sample_size]
    overrides: dict[int, int] = {}

    # Step 1: confirm "space-remapped" encoding.
    control_counts: Counter[int] = Counter(
        ord(c) for c in sample if ord(c) < 0x20 and ord(c) not in (0x0A, 0x0D)
    )
    encoded_space_found = any(
        count >= 5 and (code + dominant_offset == 0x20)
        for code, count in control_counts.items()
    )
    if not encoded_space_found:
        # Normal encoding: 0x20 is the real space, dominant offset is fine as-is.
        return overrides

    # Step 2: find misfit printables.
    # "Natural" target chars: letters, digits, spaces, and common ASCII punctuation
    # that legitimately appears in document text (brackets, angle brackets, etc.).
    # Deliberately excluded: =, ^, ~, `, |, \, &, *, %, + (rare in prose; typical garbled output).
    NATURAL: frozenset[str] = frozenset(
        "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ"
        "0123456789 '\",./:;!?-_()[]<>@#"
    )

    freq: Counter[int] = Counter(ord(c) for c in sample if ord(c) in _PRINTABLE_ASCII)

    for code, count in freq.items():
        if count < 3:
            continue
        if code in (0x0A, 0x0D):
            continue

        dom_result = code + dominant_offset

        # Dominant maps out of printable range: keep as-is.
        if not (0x20 <= dom_result <= 0x7E):
            overrides[code] = 0
            continue

        # Dominant maps to natural char: trust it.
        if chr(dom_result) in NATURAL:
            continue

        # Dominant maps to a "weird" char (operator, symbol like ^ ` ~ | etc).
        # Find the best alternative: prefer common English punctuation over rare chars.
        # Priority order for tie-breaking when multiple targets are in NATURAL:
        #   apostrophe, hyphen, period, comma, colon, semicolon, letters, digits, others.
        # Then by smallest absolute delta among same-priority targets.
        _PUNCT_PRIORITY: dict[str, int] = {
            "'": 0, '"': 1, ",": 2, ".": 3, "-": 4, ":": 5, ";": 6,
            "!": 7, "?": 8, "/": 9, "(": 10, ")": 10,
        }
        best_alt_delta: int | None = None
        best_alt_priority = (9999, 9999)  # (priority_class, abs_delta)
        for delta in range(-100, 101):
            if delta == dominant_offset:
                continue
            r = code + delta
            if not (0x20 <= r <= 0x7E):
                continue
            rc = chr(r)
            if rc not in NATURAL:
                continue
            # Skip space target unless we have no other option.
            if r == 0x20:
                continue
            prio_class = _PUNCT_PRIORITY.get(rc, (10 if rc.isalpha() or rc.isdigit() else 20))
            prio = (prio_class, abs(delta))
            if prio < best_alt_priority:
                best_alt_priority = prio
                best_alt_delta = delta
        if best_alt_delta is not None:
            overrides[code] = best_alt_delta

    return overrides


# ---------------------------------------------------------------------------
# PDF extraction via PyMuPDF — structured (dict) mode with heading detection
# ---------------------------------------------------------------------------


def _extract_pdf_structured(
    doc: fitz.Document,  # type: ignore[name-defined]
    dominant: int = 0,
    overrides: dict[int, int] | None = None,
) -> str:
    """Extract text from a PyMuPDF document using structured span data.

    Algorithm:
    1. First pass — collect all spans across all pages to compute the mode
       (most common) font size, which is treated as the body-text baseline.
    2. Second pass — for each line, apply cipher correction to each span's text
       BEFORE making heading decisions, so the emitted ## / # markers are never
       accidentally shifted.  Heading detection uses corrected text.

    Heading rules (applied in priority order):
      - max_size >= body_size + 4  →  # (level 1)
      - max_size >= body_size + 2  →  ## (level 2)
      - all_bold AND len <= 100 AND not ending in .!? →  ## (bold inference)
      - is_caps AND len <= 80 AND not ending in .!? →  ## (CAPS inference)
      - else → plain paragraph

    Consecutive body lines are grouped into paragraphs separated by blank lines.

    Args:
        doc: Open PyMuPDF Document object.
        dominant: Dominant cipher offset (0 = no correction).
        overrides: Per-codepoint override map from _build_per_char_offsets.

    Returns:
        Markdown string with ATX heading markers.
    """
    _SENTENCE_END = {".", "!", "?"}
    _overrides: dict[int, int] = overrides if overrides is not None else {}

    # --- First pass: determine body font size ---
    size_counts: Counter[int] = Counter()
    for page in doc:
        page_dict = page.get_text("dict")  # type: ignore[attr-defined]
        for block in page_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                for span in line.get("spans", []):
                    sz = span.get("size", 0)
                    if sz > 0:
                        size_counts[round(sz)] += 1

    if not size_counts:
        # No spans found — fall back to flat extraction.
        return "\n\n".join(
            page.get_text("text") for page in doc if page.get_text("text").strip()  # type: ignore[attr-defined]
        )

    body_size: int = size_counts.most_common(1)[0][0]

    # --- Second pass: emit lines ---
    lines_out: list[str] = []
    pending_body: list[str] = []  # accumulate consecutive body lines

    def flush_body() -> None:
        if pending_body:
            lines_out.append(" ".join(pending_body))
            lines_out.append("")
            pending_body.clear()

    for page in doc:
        page_dict = page.get_text("dict")  # type: ignore[attr-defined]
        for block in page_dict.get("blocks", []):
            if block.get("type") != 0:
                continue
            for line in block.get("lines", []):
                spans = line.get("spans", [])
                if not spans:
                    continue

                # Collect line text and metadata.
                # Apply cipher correction to each span's text individually so
                # the corrected text is used for heading inference and output,
                # while the ## / # markers we later prepend are never shifted.
                parts: list[str] = []
                max_size: float = 0.0
                all_bold = True
                has_non_space_span = False
                for span in spans:
                    t = span.get("text", "")
                    if dominant:
                        t = _apply_corrector(t, dominant, _overrides)
                    if not t.strip():
                        # Keep whitespace spans for spacing but don't affect bold/caps.
                        parts.append(t)
                        continue
                    has_non_space_span = True
                    parts.append(t)
                    sz = span.get("size", 0)
                    if sz > max_size:
                        max_size = sz
                    flags = span.get("flags", 0)
                    if not (flags & _FITZ_BOLD_FLAG):
                        all_bold = False

                line_text = "".join(parts).strip()
                if not line_text:
                    continue

                if not has_non_space_span:
                    all_bold = False

                line_len = len(line_text)
                ends_sentence = bool(line_text) and line_text[-1] in _SENTENCE_END
                is_caps = (
                    line_text.upper() == line_text
                    and any(c.isalpha() for c in line_text)
                )

                max_size_rounded = round(max_size)

                # Determine heading level.
                if max_size_rounded >= body_size + 4:
                    flush_body()
                    lines_out.append(f"# {line_text}")
                    lines_out.append("")
                elif max_size_rounded >= body_size + 2:
                    flush_body()
                    lines_out.append(f"## {line_text}")
                    lines_out.append("")
                elif (
                    _PDF_HEADING_INFERENCE_ENABLED
                    and all_bold
                    and line_len <= 100
                    and not ends_sentence
                ):
                    flush_body()
                    lines_out.append(f"## {line_text}")
                    lines_out.append("")
                elif (
                    _PDF_HEADING_INFERENCE_ENABLED
                    and is_caps
                    and line_len <= 80
                    and not ends_sentence
                ):
                    flush_body()
                    lines_out.append(f"## {line_text}")
                    lines_out.append("")
                else:
                    pending_body.append(line_text)

    flush_body()

    # Remove leading/trailing blank lines and collapse triple+ blanks.
    result = "\n".join(lines_out)
    result = re.sub(r"\n{3,}", "\n\n", result).strip()
    return result


def _build_cipher_corrector(
    doc: fitz.Document,  # type: ignore[name-defined]
) -> tuple[bool, int, dict[int, int]]:
    """Detect CMap shift parameters from all raw text in the document.

    Returns a 3-tuple:
      - correction_needed: True if the text needs cipher correction.
      - dominant_offset: The dominant shift to apply to non-printable chars.
      - overrides: Per-codepoint override map for printable "misfit" chars.
    """
    # Gather a flat sample from the raw document text (no correction yet).
    raw_chunks: list[str] = []
    for page in doc:
        raw_chunks.append(page.get_text("text"))  # type: ignore[attr-defined]
    raw_text = "".join(raw_chunks)

    if not raw_text.strip():
        return False, 0, {}

    printable_count = sum(1 for c in raw_text if 0x20 <= ord(c) <= 0x7E)
    printable_ratio = printable_count / len(raw_text) if raw_text else 1.0

    if printable_ratio >= 0.90:
        return False, 0, {}

    dominant = _detect_cmap_offset_dominant(raw_text)
    if dominant == 0:
        return False, 0, {}

    overrides = _build_per_char_offsets(raw_text, dominant)
    return True, dominant, overrides


def _apply_corrector(text: str, dominant: int, overrides: dict[int, int]) -> str:
    """Apply cipher correction using pre-computed dominant offset and overrides.

    This is the character-by-character application step, separated from detection
    so that span text can be corrected independently before heading markers are added.

    Returns:
        Corrected string.
    """
    out: list[str] = []
    for ch in text:
        code = ord(ch)
        if code in (0x0A, 0x0D):
            out.append(ch)
            continue
        if code in _PRINTABLE_ASCII:
            alt_offset = overrides.get(code)
            if alt_offset is None:
                dom_result = code + dominant
                out.append(chr(dom_result) if 0x20 <= dom_result <= 0x7E else ch)
            else:
                corrected = code + alt_offset
                out.append(chr(corrected) if 0x20 <= corrected <= 0x7E else ch)
        else:
            corrected = code + dominant
            out.append(chr(corrected) if 0x20 <= corrected <= 0x7E else " ")
    return "".join(out)


def _extract_pdf_with_pymupdf(data: bytes) -> str:
    """Extract text from a PDF using PyMuPDF, with automatic CMap-offset correction.

    PyMuPDF is used as the primary extraction engine rather than pypdf because it
    produces better results on PDFs with missing or broken /ToUnicode CMaps.
    However, a class of PDFs (common from TCPDF, wkhtmltopdf, iText) ships a CMap
    that is an identity mapping shifted by a constant offset, causing both pypdf and
    PyMuPDF to return uniformly garbled text.  This function detects such a shift and
    corrects it automatically.

    When MARKITDOWN_PDF_HEADING_INFERENCE is enabled (default), uses structured
    "dict" extraction to detect headings from font size, bold flags, and ALL-CAPS
    heuristics.  When disabled, falls back to flat "text" extraction.

    CMap correction is detected once across the whole document and applied to
    individual span texts BEFORE heading markers are added, so the `#` and `##`
    prefixes are never accidentally shifted.

    Returns:
        Extracted and offset-corrected Markdown string.

    Raises:
        ValueError: PyMuPDF could not open the bytes as a PDF.
    """
    doc = fitz.open(stream=data, filetype="pdf")

    correction_needed, dominant, overrides = _build_cipher_corrector(doc)

    if _PDF_HEADING_INFERENCE_ENABLED:
        full_text = _extract_pdf_structured(doc, dominant if correction_needed else 0, overrides)
    else:
        # Legacy flat extraction path (MARKITDOWN_PDF_HEADING_INFERENCE=0).
        chunks: list[str] = []
        for page in doc:
            text = page.get_text("text")  # type: ignore[attr-defined]
            if correction_needed:
                text = _apply_corrector(text, dominant, overrides)
            if text.strip():
                chunks.append(text)
        full_text = "\n\n".join(chunks)

    doc.close()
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
