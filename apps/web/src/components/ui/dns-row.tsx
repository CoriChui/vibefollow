import * as React from 'react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Pill } from './badge';

export interface DnsRowProps extends React.HTMLAttributes<HTMLDivElement> {
  type: 'TXT' | 'CNAME' | 'MX' | 'A';
  /** Full FQDN for the record. When `parentDomain` is supplied and `name`
   *  ends with `.<parentDomain>`, the trailing suffix is rendered in a
   *  faded color so the user-typeable prefix stands out. */
  name: string;
  /** Bare apex domain (e.g. `startclaw.ai`). When set, the row splits
   *  `name` into prefix + faded suffix. Most DNS providers (Cloudflare,
   *  DigitalOcean, Namecheap, GoDaddy) auto-append the parent domain to
   *  whatever you type in their Hostname field — surfacing only the
   *  prefix prevents the doubled-suffix gotcha. */
  parentDomain?: string;
  value: string;
  status: 'verified' | 'pending';
  onCopy?: () => void;
}

function splitHostname(name: string, parentDomain?: string): { prefix: string; suffix: string } {
  if (!parentDomain) return { prefix: name, suffix: '' };
  const suffix = `.${parentDomain}`;
  if (!name.endsWith(suffix) || name === suffix) return { prefix: name, suffix: '' };
  return { prefix: name.slice(0, -suffix.length), suffix };
}

/**
 * DnsRow — one DNS record (TXT / CNAME / MX / A) with explicit copy
 * affordances for both the hostname and the value.
 *
 * UX history: a previous iteration only labeled the host copy button
 * explicitly; the value was a click-on-text button that founders kept
 * missing. The last row's value also intermittently failed to copy due
 * to event bubbling. This version surfaces TWO equivalent copy buttons
 * on the right (Copy host / Copy value) and stops event propagation on
 * each so any wrapping table-row click handler can't swallow the click.
 */
const DnsRow = React.forwardRef<HTMLDivElement, DnsRowProps>(
  ({ className, type, name, parentDomain, value, status, onCopy, ...props }, ref) => {
    const [copiedField, setCopiedField] = useState<'host' | 'value' | null>(null);
    const { prefix, suffix } = splitHostname(name, parentDomain);

    function copy(e: React.MouseEvent, text: string, field: 'host' | 'value') {
      // Prevent any wrapping handler (table row click, sticky-bar tap, etc.)
      // from intercepting the copy click. This fixes the historical
      // "last row's value doesn't copy" report.
      e.preventDefault();
      e.stopPropagation();
      void navigator.clipboard.writeText(text).then(() => {
        setCopiedField(field);
        onCopy?.();
        setTimeout(() => setCopiedField(null), 1500);
      });
    }

    return (
      <div
        ref={ref}
        className={cn(
          'grid gap-3 md:gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0',
          className,
        )}
        style={{ gridTemplateColumns: '70px minmax(0,1fr) 110px auto' }}
        {...props}
      >
        {/* Type */}
        <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-rust">
          {type}
        </span>

        {/* Name + value, each with a clear inline label */}
        <div className="min-w-0 space-y-1">
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-charcoal-soft flex-none w-12">
              Host
            </span>
            <span className="font-mono text-[12px] truncate min-w-0 flex-1">
              <span className="text-teal-deep">{prefix}</span>
              {suffix && <span className="text-charcoal-soft opacity-60">{suffix}</span>}
            </span>
          </div>
          <div className="flex items-baseline gap-2">
            <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-charcoal-soft flex-none w-12">
              Value
            </span>
            <span className="font-mono text-[12px] text-charcoal truncate min-w-0 flex-1">
              {value}
            </span>
          </div>
        </div>

        {/* Status pill */}
        <Pill variant={status === 'verified' ? 'approved' : 'pending'}>
          {status === 'verified' ? 'Verified' : 'Pending'}
        </Pill>

        {/* Two explicit copy buttons stacked vertically so the value gets
            equal affordance with the host. The previous design surfaced
            only "Copy host" — founders missed that the value text itself
            was clickable. */}
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={(e) => copy(e, prefix, 'host')}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-[5px] border-[1.5px] border-charcoal bg-cream rounded-pill font-mono text-[10px] uppercase tracking-[0.1em] cursor-pointer hover:bg-mustard hover:border-mustard transition-colors whitespace-nowrap"
            aria-label="Copy hostname"
          >
            {copiedField === 'host' ? '✓ Copied' : '⧉ Host'}
          </button>
          <button
            type="button"
            onClick={(e) => copy(e, value, 'value')}
            className="inline-flex items-center justify-center gap-1 px-2.5 py-[5px] border-[1.5px] border-charcoal bg-cream rounded-pill font-mono text-[10px] uppercase tracking-[0.1em] cursor-pointer hover:bg-mustard hover:border-mustard transition-colors whitespace-nowrap"
            aria-label="Copy value"
          >
            {copiedField === 'value' ? '✓ Copied' : '⧉ Value'}
          </button>
        </div>
      </div>
    );
  },
);
DnsRow.displayName = 'DnsRow';

export { DnsRow };
