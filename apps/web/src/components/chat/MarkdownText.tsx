/**
 * MarkdownText — renders an assistant message as markdown.
 *
 * Used only for the assistant bubble in the chat slide-over. Founder-typed
 * input stays as plain text (it shouldn't be interpreted as markdown).
 *
 * Safety:
 *   react-markdown does NOT execute scripts and does NOT render raw HTML
 *   by default — `<script>` or `<img onerror>` in the model's output is
 *   rendered as escaped text. We don't add `rehype-raw` so this stays
 *   strict-by-default.
 *
 * Streaming:
 *   The component re-renders on every text delta. react-markdown handles
 *   partial markdown gracefully (e.g. an unclosed `**` shows literal
 *   asterisks until the closing pair arrives, then snaps to bold).
 */

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Components } from 'react-markdown';

interface Props {
  text: string;
  /** Add to the outer container — useful for chat-bubble width / typography overrides. */
  className?: string;
}

// Tailwind-flavoured per-element styling. Keeps the chat aesthetic (cream
// surfaces, charcoal text, mid-century type). External links open in a new
// tab with `noreferrer` so the dashboard origin isn't leaked.
const COMPONENTS: Components = {
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0 leading-[1.6]">{children}</p>,
  h1: ({ children }) => (
    <h1 className="font-serif font-bold text-[18px] mt-3 mb-2 text-charcoal">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="font-serif font-semibold text-[16px] mt-3 mb-2 text-charcoal">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="font-serif font-semibold text-[15px] mt-2 mb-1.5 text-charcoal">{children}</h3>
  ),
  strong: ({ children }) => <strong className="font-semibold text-charcoal">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
  a: ({ href, children }) => (
    <a
      href={href}
      className="text-teal-deep underline underline-offset-2 hover:opacity-80"
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
    </a>
  ),
  ul: ({ children }) => <ul className="my-2 ml-5 list-disc space-y-1">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 ml-5 list-decimal space-y-1">{children}</ol>,
  li: ({ children }) => <li className="leading-[1.55]">{children}</li>,
  code: ({ children, className }) => {
    // ```fenced``` blocks vs `inline` — react-markdown wraps fenced in a parent <pre>
    // and passes a `language-X` class. Inline code has no className.
    const isInline = !className;
    if (isInline) {
      return (
        <code className="font-mono text-[12px] bg-cream-deep px-1 py-0.5 rounded">{children}</code>
      );
    }
    return (
      <code className="font-mono text-[12px] block whitespace-pre-wrap break-words">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <pre className="my-2 bg-cream-deep border border-line rounded-[8px] px-3 py-2 overflow-x-auto">
      {children}
    </pre>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 pl-3 border-l-2 border-line text-charcoal-soft italic">
      {children}
    </blockquote>
  ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="w-full border-collapse text-[13px]">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="border-b-[1.5px] border-line">{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr className="border-b border-line/50 last:border-b-0">{children}</tr>,
  th: ({ children }) => (
    <th className="text-left font-mono uppercase tracking-[0.08em] text-[10px] text-charcoal-soft px-2 py-1.5">
      {children}
    </th>
  ),
  td: ({ children }) => <td className="px-2 py-1.5 align-top">{children}</td>,
  hr: () => <hr className="my-3 border-line" />,
};

export function MarkdownText({ text, className }: Props) {
  return (
    <div className={className}>
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={COMPONENTS}>
        {text}
      </ReactMarkdown>
    </div>
  );
}
