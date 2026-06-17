import { Button } from '@/components/ui/button';
import type { DemoEmail, DemoProductContext } from '@/lib/demo-client';

interface InboxEmailProps {
  email: DemoEmail;
  productContext: DemoProductContext;
  senderName?: string;
  senderEmail?: string;
}

/**
 * Renders a demo email in an inbox-card style.
 *
 * Body is rendered from `bodyText` as paragraphs — never innerHTML — to avoid
 * any XSS risk from the AI-generated `bodyHtml`. Each blank-line-separated
 * chunk becomes a `<p>`.
 */
export function InboxEmail({ email, productContext, senderName, senderEmail }: InboxEmailProps) {
  const paragraphs = email.bodyText
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  // Founder-provided name/email take precedence; fall back to product context defaults.
  const displayName = senderName ?? productContext.productName;

  // From line: "Name <email>" when both present, otherwise whichever is available.
  const fromLine =
    senderName && senderEmail
      ? `${senderName} <${senderEmail}>`
      : (senderName ?? senderEmail ?? `noreply@${productContext.domain}`);

  return (
    <article
      aria-label="Generated email preview"
      className="rounded-card border-[1.5px] border-charcoal bg-paper shadow-stamp overflow-hidden"
    >
      {/* Inbox header row */}
      <div className="flex items-start justify-between gap-4 border-b border-charcoal/20 px-5 py-4">
        <div className="flex items-start gap-3">
          {/* Avatar circle */}
          <div
            aria-hidden="true"
            className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-charcoal text-cream text-sm font-medium select-none"
          >
            {displayName.charAt(0).toUpperCase()}
          </div>
          <div>
            <p className="text-sm font-semibold text-charcoal leading-tight">{displayName}</p>
            <p className="text-xs text-charcoal-soft">{fromLine}</p>
          </div>
        </div>
        <span className="text-xs text-charcoal-soft whitespace-nowrap mt-0.5">Demo preview</span>
      </div>

      {/* Subject line */}
      <div className="border-b border-charcoal/20 px-5 py-3">
        <p className="text-base font-semibold text-charcoal">{email.subject}</p>
      </div>

      {/* Body */}
      <div className="px-5 py-5 space-y-3">
        {paragraphs.map((para, idx) => (
          <p key={idx} className="text-sm text-charcoal leading-relaxed">
            {para}
          </p>
        ))}
      </div>

      {/* CTA */}
      {email.ctaLabel && email.ctaUrl && (
        <div className="border-t border-charcoal/20 px-5 py-4">
          <Button variant="primary" size="touch" asChild>
            <a href={email.ctaUrl} target="_blank" rel="noopener noreferrer">
              {email.ctaLabel}
            </a>
          </Button>
        </div>
      )}
    </article>
  );
}
