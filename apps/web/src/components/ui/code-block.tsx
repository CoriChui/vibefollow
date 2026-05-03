import * as React from 'react';
import { cn } from '@/lib/utils';

export interface CodeBlockProps {
  code: string;
  language?: 'bash' | 'json' | 'http' | 'plain';
  className?: string;
  /** Optional caption rendered above the block (e.g. "Run from your backend"). */
  caption?: React.ReactNode;
  /** Hide the copy button (rare — defaults to shown). */
  hideCopy?: boolean;
}

/**
 * Mid-century code block — paper background, charcoal 1.5px border, DM Mono
 * body, with a hover-revealed Copy button in the top-right that flips to
 * "Copied" for ~1.5s after success.
 *
 * Designed to host shell snippets, JSON payloads, and DNS record values.
 * Preserves whitespace + line breaks; horizontally scrolls on overflow so
 * long URLs / API keys don't wrap mid-token.
 */
export function CodeBlock({
  code,
  language = 'plain',
  className,
  caption,
  hideCopy,
}: CodeBlockProps) {
  const [copied, setCopied] = React.useState(false);
  const timeoutRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
    };
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore — older browsers without clipboard permission. The block
      // is still selectable / copyable via keyboard so we don't need a
      // fallback here.
    }
  }

  return (
    <div className={cn('group/codeblock', className)}>
      {caption && <div className="mb-1.5 text-[11px] font-mono text-charcoal-soft">{caption}</div>}
      <div className="relative">
        <pre
          className={cn(
            'bg-paper border-[1.5px] border-charcoal rounded-card',
            'font-mono text-[12px] leading-[1.6] text-charcoal',
            'p-4 pr-16 overflow-x-auto whitespace-pre',
            'selection:bg-orange/30',
          )}
          // language attr is informational; we don't ship a syntax highlighter
          // (overkill for the snippets we use). It's preserved for future use.
          data-language={language}
        >
          <code>{code}</code>
        </pre>
        {!hideCopy && (
          <button
            type="button"
            onClick={() => void handleCopy()}
            aria-label={copied ? 'Copied' : 'Copy to clipboard'}
            className={cn(
              'absolute top-2 right-2 inline-flex items-center gap-1.5',
              'rounded-pill border-[1.5px] px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.12em]',
              'transition-all duration-150',
              copied
                ? 'border-teal bg-teal/10 text-teal-deep'
                : 'border-charcoal/40 bg-cream text-charcoal-soft hover:border-charcoal hover:text-charcoal',
            )}
          >
            <svg
              viewBox="0 0 12 12"
              width="11"
              height="11"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              {copied ? (
                <path d="M2 6.5l2.5 2.5L10 3.5" />
              ) : (
                <>
                  <rect x="3.5" y="3.5" width="6.5" height="6.5" rx="1" />
                  <path d="M2 7.5V2.5h5" />
                </>
              )}
            </svg>
            {copied ? 'Copied' : 'Copy'}
          </button>
        )}
      </div>
    </div>
  );
}
