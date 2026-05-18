/**
 * DnsRecordCard — mobile (<md) presentation for a DKIM / CNAME / DMARC
 * record. At md+ keep using the original `<DnsRow>` grid; below md callers
 * should switch to this card via `useIsBelow('md')`.
 *
 * Layout:
 *   - Type pill (TXT / CNAME) as the eyebrow
 *   - Hostname rendered primary, monospace, wrap-anywhere; faded parent
 *     domain suffix mirrors `<DnsRow>` behaviour so the founder copies only
 *     the prefix
 *   - Value rendered secondary, monospace, full-text horizontally scrollable
 *   - Status pill on its own row
 *   - Two explicit copy buttons (hostname + value) — 44px touch targets,
 *     always visible (no hover affordance)
 *
 * Same data contract as <DnsRow> so screen-dns + settings can reuse it.
 */

import { useState } from 'react';
import { Pill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export interface DnsRecordCardProps {
  type: 'TXT' | 'CNAME' | 'MX' | 'A';
  name: string;
  parentDomain?: string;
  value: string;
  status: 'verified' | 'pending';
  className?: string;
}

function splitHostname(name: string, parentDomain?: string): { prefix: string; suffix: string } {
  if (!parentDomain) return { prefix: name, suffix: '' };
  const suffix = `.${parentDomain}`;
  if (!name.endsWith(suffix) || name === suffix) return { prefix: name, suffix: '' };
  return { prefix: name.slice(0, -suffix.length), suffix };
}

export function DnsRecordCard({
  type,
  name,
  parentDomain,
  value,
  status,
  className,
}: DnsRecordCardProps) {
  const [copied, setCopied] = useState<'host' | 'value' | null>(null);
  const { prefix, suffix } = splitHostname(name, parentDomain);

  function copy(text: string, field: 'host' | 'value') {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(field);
      setTimeout(() => setCopied(null), 1500);
    });
  }

  return (
    <div
      className={cn(
        'border-[1.5px] border-charcoal bg-paper rounded-card p-4 space-y-3',
        className,
      )}
    >
      <div className="flex items-center justify-between gap-3">
        <span className="font-mono text-[11px] font-medium tracking-[0.08em] text-rust uppercase">
          {type}
        </span>
        <Pill variant={status === 'verified' ? 'approved' : 'pending'}>
          {status === 'verified' ? 'Verified' : 'Pending'}
        </Pill>
      </div>

      <div className="space-y-1.5">
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-charcoal-soft">
          Hostname
        </p>
        <p
          className="font-mono text-[13px] text-charcoal break-all leading-snug"
          aria-label={`Hostname ${prefix}`}
        >
          <span className="text-teal-deep">{prefix}</span>
          {suffix && <span className="text-charcoal-soft opacity-60">{suffix}</span>}
        </p>
        <Button
          type="button"
          variant="default"
          size="touch"
          onClick={() => copy(prefix, 'host')}
          className="font-mono text-[11px] uppercase tracking-[0.1em]"
          aria-label="Copy hostname"
        >
          {copied === 'host' ? '✓ Copied' : 'Copy hostname'}
        </Button>
      </div>

      <div className="space-y-1.5">
        <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-charcoal-soft">
          Value
        </p>
        <pre
          className="font-mono text-[12px] text-charcoal bg-cream-warm border-[1.5px] border-line rounded-card px-2.5 py-2 overflow-x-auto whitespace-pre leading-snug"
          aria-label="Record value"
        >
          {value}
        </pre>
        <Button
          type="button"
          variant="default"
          size="touch"
          onClick={() => copy(value, 'value')}
          className="font-mono text-[11px] uppercase tracking-[0.1em]"
          aria-label="Copy value"
        >
          {copied === 'value' ? '✓ Copied' : 'Copy value'}
        </Button>
      </div>
    </div>
  );
}
