import * as React from 'react';
import { useState } from 'react';
import { cn } from '@/lib/utils';
import { Pill } from './badge';

export interface DnsRowProps extends React.HTMLAttributes<HTMLDivElement> {
  type: 'TXT' | 'CNAME' | 'MX' | 'A';
  name: string;
  value: string;
  status: 'verified' | 'pending';
  onCopy?: () => void;
}

const DnsRow = React.forwardRef<HTMLDivElement, DnsRowProps>(
  ({ className, type, name, value, status, onCopy, ...props }, ref) => {
    const [copied, setCopied] = useState(false);

    function handleCopy() {
      void navigator.clipboard.writeText(value).then(() => {
        setCopied(true);
        onCopy?.();
        setTimeout(() => setCopied(false), 1500);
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

        {/* Name + value */}
        <div className="min-w-0">
          <div className="font-mono text-[12px] text-teal-deep truncate">{name}</div>
          <div className="font-mono text-[12px] text-charcoal truncate mt-0.5">{value}</div>
        </div>

        {/* Status pill */}
        <Pill variant={status === 'verified' ? 'approved' : 'pending'}>
          {status === 'verified' ? 'Verified' : 'Pending'}
        </Pill>

        {/* Copy button */}
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2.5 py-[5px] border-[1.5px] border-charcoal bg-cream rounded-pill font-mono text-[10px] uppercase tracking-[0.1em] cursor-pointer hover:bg-mustard hover:border-mustard transition-colors"
        >
          {copied ? '✓ Copied' : '⧉ Copy'}
        </button>
      </div>
    );
  },
);
DnsRow.displayName = 'DnsRow';

export { DnsRow };
