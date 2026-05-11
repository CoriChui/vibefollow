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

const DnsRow = React.forwardRef<HTMLDivElement, DnsRowProps>(
  ({ className, type, name, parentDomain, value, status, onCopy, ...props }, ref) => {
    const [copiedField, setCopiedField] = useState<'host' | 'value' | null>(null);
    const { prefix, suffix } = splitHostname(name, parentDomain);

    function copy(text: string, field: 'host' | 'value') {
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
          'grid gap-4 px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0',
          className,
        )}
        style={{ gridTemplateColumns: '80px 1fr 130px 110px' }}
        {...props}
      >
        {/* Type */}
        <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-rust">
          {type}
        </span>

        {/* Name (with faded parent domain) + value */}
        <div className="min-w-0">
          <button
            type="button"
            onClick={() => copy(prefix, 'host')}
            className="font-mono text-[12px] text-left truncate w-full hover:opacity-70 transition-opacity cursor-pointer"
            title={`Click to copy hostname: ${prefix}`}
            aria-label={`Copy hostname ${prefix}`}
          >
            <span className="text-teal-deep">{prefix}</span>
            {suffix && <span className="text-charcoal-soft opacity-60">{suffix}</span>}
            {copiedField === 'host' && (
              <span className="ml-2 text-[10px] uppercase tracking-[0.1em] text-mustard">
                ✓ host copied
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={() => copy(value, 'value')}
            className="font-mono text-[12px] text-charcoal text-left truncate w-full mt-0.5 hover:opacity-70 transition-opacity cursor-pointer"
            title="Click to copy value"
            aria-label="Copy value"
          >
            {value}
            {copiedField === 'value' && (
              <span className="ml-2 text-[10px] uppercase tracking-[0.1em] text-mustard">
                ✓ value copied
              </span>
            )}
          </button>
        </div>

        {/* Status pill */}
        <Pill variant={status === 'verified' ? 'approved' : 'pending'}>
          {status === 'verified' ? 'Verified' : 'Pending'}
        </Pill>

        {/* Copy button — copies the host (the most error-prone field) */}
        <button
          type="button"
          onClick={() => copy(prefix, 'host')}
          className="inline-flex items-center gap-1 px-2.5 py-[5px] border-[1.5px] border-charcoal bg-cream rounded-pill font-mono text-[10px] uppercase tracking-[0.1em] cursor-pointer hover:bg-mustard hover:border-mustard transition-colors"
          aria-label="Copy hostname"
        >
          {copiedField === 'host' ? '✓ Copied' : '⧉ Copy host'}
        </button>
      </div>
    );
  },
);
DnsRow.displayName = 'DnsRow';

export { DnsRow };
