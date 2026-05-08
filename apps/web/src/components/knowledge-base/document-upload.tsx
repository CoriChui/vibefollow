import { useEffect, useRef, useState } from 'react';
import { DotsLoader } from '@/components/icons/dots-loader';
import { cn } from '@/lib/utils';
import { uploadAndExtract, type ExtractionResult } from '@/lib/kb-upload-client';

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB
const ALLOWED_EXT = /\.(pdf|docx|txt|md)$/i;

const EXTRACTION_CAPTIONS = [
  'Reading the document…',
  'Finding sections…',
  'Extracting text…',
  'Almost there…',
];

// ── Props ─────────────────────────────────────────────────────────────────────

export interface DocumentUploadProps {
  projectId: string;
  onExtracted: (extraction: ExtractionResult) => void;
  disabled?: boolean;
}

// ── Component ─────────────────────────────────────────────────────────────────

export function DocumentUpload({ projectId, onExtracted, disabled = false }: DocumentUploadProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragOver, setDragOver] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [captionIndex, setCaptionIndex] = useState(0);

  // Cycle captions while extracting
  useEffect(() => {
    if (!extracting) {
      setCaptionIndex(0);
      return;
    }
    const id = setInterval(() => {
      setCaptionIndex((i) => Math.min(i + 1, EXTRACTION_CAPTIONS.length - 1));
    }, 2500);
    return () => clearInterval(id);
  }, [extracting]);

  function validateFile(file: File): string | null {
    if (file.size > MAX_FILE_BYTES) {
      return 'File too large (max 25 MB)';
    }
    if (!ALLOWED_EXT.test(file.name)) {
      return 'Wrong format — only PDF, DOCX, TXT, and MD';
    }
    return null;
  }

  async function processFile(file: File) {
    setError(null);
    const validationError = validateFile(file);
    if (validationError) {
      setError(validationError);
      return;
    }

    setExtracting(true);
    try {
      const result = await uploadAndExtract(projectId, file);
      onExtracted(result);
    } catch (err) {
      setError(`Extraction failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      setExtracting(false);
    }
  }

  function handleFileInputChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    void processFile(file);
    // Reset so the same file can be re-selected after an error
    e.target.value = '';
  }

  function handleClick() {
    if (disabled || extracting) return;
    inputRef.current?.click();
  }

  function handleDragOver(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    if (!disabled && !extracting) setDragOver(true);
  }

  function handleDragLeave(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
  }

  function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragOver(false);
    if (disabled || extracting) return;
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    void processFile(file);
  }

  return (
    <div>
      {/* Drop zone */}
      <div
        role="button"
        tabIndex={disabled || extracting ? -1 : 0}
        aria-label="Upload document"
        aria-disabled={disabled || extracting}
        onClick={handleClick}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') handleClick();
        }}
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={cn(
          'relative flex flex-col items-center justify-center min-h-[220px] rounded-card',
          'border-[1.5px] border-dashed cursor-pointer select-none transition-colors',
          dragOver
            ? 'border-orange bg-orange/5'
            : 'border-line-strong bg-cream hover:border-charcoal hover:bg-cream-warm',
          (disabled || extracting) && 'pointer-events-none opacity-60',
        )}
      >
        {extracting ? (
          /* Loading state */
          <div
            className="flex flex-col items-center text-center px-8 py-10"
            role="status"
            aria-live="polite"
          >
            <DotsLoader size={12} className="mb-6" aria-label="Reading document" />
            <p
              key={captionIndex}
              className="font-serif text-[22px] text-charcoal [font-variation-settings:'opsz'_22,'SOFT'_30] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
            >
              {EXTRACTION_CAPTIONS[captionIndex]}
            </p>
          </div>
        ) : (
          /* Default / idle state */
          <div className="flex flex-col items-center text-center px-8 py-10">
            {/* Mustard "+" icon */}
            <div
              className="flex items-center justify-center w-12 h-12 rounded-full bg-mustard/10 mb-5"
              aria-hidden="true"
            >
              <span className="font-serif font-bold text-[32px] leading-none text-mustard select-none">
                +
              </span>
            </div>

            <p className="font-serif text-[18px] font-semibold text-charcoal mb-1">
              Drop a PDF, DOCX, TXT, or MD
            </p>
            <p className="text-sm text-charcoal-soft mb-3">or click to browse</p>
            <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
              Max 25 MB · PDF · DOCX · TXT · MD
            </p>
          </div>
        )}

        {/* Hidden file input — sr-only and triggered by the styled button above.
            TODO(ui-primitive): file — replace with a FileInput primitive once
            we standardize the upload trigger styling across the app. */}
        <input
          ref={inputRef}
          type="file"
          accept=".pdf,.docx,.txt,.md"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={handleFileInputChange}
        />
      </div>

      {/* Error message */}
      {error && (
        <p className="mt-3 text-sm text-rust" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
