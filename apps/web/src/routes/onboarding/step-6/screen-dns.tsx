import { useEffect, useRef, useState } from 'react';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { sendTestEmail } from '@/lib/settings-client';

const POLL_INTERVAL_MS = 30_000;
// Maximum chars of the DKIM value rendered before truncation. The full string is
// always copied to clipboard via the Copy button regardless of display state.
const DKIM_VALUE_PREVIEW_CHARS = 28;

interface CopyButtonProps {
  value: string;
  ariaLabel: string;
}

function CopyButton({ value, ariaLabel }: CopyButtonProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleCopy() {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
      }, 2000);
    });
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel}
      className={[
        'ml-2 shrink-0 rounded px-2 py-0.5 text-xs font-medium transition-colors',
        copied ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
      ].join(' ')}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

interface DnsRowProps {
  label: string; // for aria
  hostLabel: string;
  host: string;
  valueLabel: string;
  value: string;
  // When true, value is truncated visually with a "show full" toggle; clipboard always carries full.
  truncatable?: boolean;
}

function DnsRow({ label, hostLabel, host, valueLabel, value, truncatable }: DnsRowProps) {
  const [showFull, setShowFull] = useState(false);
  const truncated = truncatable && value.length > DKIM_VALUE_PREVIEW_CHARS;
  const renderedValue =
    truncated && !showFull ? `${value.slice(0, DKIM_VALUE_PREVIEW_CHARS)}…` : value;

  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 text-xs font-medium text-gray-500 pt-0.5">{hostLabel}</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{host}</span>
          <CopyButton value={host} ariaLabel={`Copy ${label} host`} />
        </div>
      </div>
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 text-xs font-medium text-gray-500 pt-0.5">{valueLabel}</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{renderedValue}</span>
          <CopyButton value={value} ariaLabel={`Copy ${label} value`} />
        </div>
      </div>
      {truncated && (
        <button
          type="button"
          onClick={() => setShowFull((s) => !s)}
          className="ml-22 text-xs text-gray-500 hover:text-gray-700 underline"
          aria-label={showFull ? `Hide full ${label} value` : `Show full ${label} value`}
        >
          {showFull ? 'Hide' : 'Show full'}
        </button>
      )}
    </div>
  );
}

interface StatusBannerProps {
  status: EmailDomain['status'];
}

function StatusBanner({ status }: StatusBannerProps) {
  if (status === 'verified') {
    return (
      <div
        className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-2.5 text-sm font-medium text-green-800"
        role="status"
        aria-live="polite"
      >
        <span aria-hidden="true">✓</span>
        DNS verified
      </div>
    );
  }
  if (status === 'verification_failed') {
    return (
      <div
        className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900"
        role="status"
        aria-live="polite"
      >
        <span aria-hidden="true">⚠</span>
        <span>Verification taking longer than expected — re-check the records below.</span>
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-4 py-2.5 text-sm text-blue-800"
      role="status"
      aria-live="polite"
    >
      Waiting for DNS to propagate…
    </div>
  );
}

interface TestSendButtonProps {
  projectId: string;
}

function TestSendButton({ projectId }: TestSendButtonProps) {
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleTestSend() {
    setError(null);
    setSent(false);
    setSending(true);
    try {
      await sendTestEmail(projectId);
      setSent(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send test email');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={() => {
          void handleTestSend();
        }}
        disabled={sending}
        className="inline-flex items-center gap-1.5 rounded-md border border-gray-300 bg-white px-3 py-1.5 text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
        aria-label="Send a trial test email"
      >
        <span aria-hidden="true">✉</span>
        {sending ? 'Sending…' : sent ? 'Sent — check your inbox' : 'Send a test email'}
      </button>
      {error ? (
        <span className="text-xs text-red-600" role="alert">
          {error}
        </span>
      ) : !sent ? (
        <span className="text-xs text-gray-400">See it work before touching DNS</span>
      ) : null}
    </div>
  );
}

interface Props {
  projectId: string;
  domain: EmailDomain;
  onVerified: () => void;
  onLater: () => void;
}

export function ScreenDns({ projectId, domain: initialDomain, onVerified, onLater }: Props) {
  const [domain, setDomain] = useState<EmailDomain>(initialDomain);
  const [showDmarc, setShowDmarc] = useState(false);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (domain.dkimVerified) {
      onVerified();
      return;
    }

    intervalRef.current = setInterval(() => {
      void get(projectId).then((updated) => {
        if (updated) {
          setDomain(updated);
          if (updated.dkimVerified) {
            if (intervalRef.current) clearInterval(intervalRef.current);
            onVerified();
          }
        }
      });
    }, POLL_INTERVAL_MS);

    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [projectId]);

  const showTestSend = !domain.dkimVerified && domain.transientSendActive;

  return (
    <div className="space-y-5">
      {/* Title row with primary action top-right */}
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <h1 className="text-2xl font-semibold text-gray-900">Add 2 DNS records</h1>
          <p className="mt-1 text-sm text-gray-500">
            For <span className="font-mono font-medium">{domain.name}</span>. We&apos;ll check
            automatically every 30 seconds.
          </p>
        </div>
        {showTestSend && <TestSendButton projectId={projectId} />}
      </div>

      <StatusBanner status={domain.status} />

      {/* Two compact records — no section header, no Type labels */}
      <div className="rounded-lg border border-gray-200 bg-white divide-y divide-gray-100">
        <div className="p-4 space-y-2">
          <div className="text-sm font-semibold text-gray-900">DKIM (TXT)</div>
          <DnsRow
            label="DKIM"
            hostLabel="Host"
            host={domain.dkimHost}
            valueLabel="Value"
            value={domain.dkimTextValue}
            truncatable
          />
        </div>
        <div className="p-4 space-y-2">
          <div className="text-sm font-semibold text-gray-900">Return-Path (CNAME)</div>
          <DnsRow
            label="Return-Path"
            hostLabel="Host"
            host={domain.returnPathHost}
            valueLabel="Target"
            value={domain.returnPathCNAMEValue}
          />
        </div>
      </div>

      {/* Optional DMARC behind disclosure — most founders never need to expand */}
      <div>
        <button
          type="button"
          onClick={() => setShowDmarc((s) => !s)}
          className="text-sm text-gray-500 hover:text-gray-700"
          aria-label={showDmarc ? 'Hide optional DMARC record' : 'Show optional DMARC record'}
          aria-expanded={showDmarc}
        >
          {showDmarc ? '▾' : '▸'} Optional: DMARC record (improves deliverability)
        </button>
        {showDmarc && (
          <div className="mt-2 rounded-lg border border-gray-200 bg-white p-4 space-y-2">
            <div className="text-sm font-semibold text-gray-900">DMARC (TXT)</div>
            <DnsRow
              label="DMARC"
              hostLabel="Host"
              host="_dmarc"
              valueLabel="Value"
              value={domain.recommendedDmarcTxt}
            />
          </div>
        )}
      </div>

      <div className="flex flex-col items-end gap-1 pt-1">
        <button
          type="button"
          onClick={onLater}
          className="text-sm text-gray-500 hover:text-gray-700 underline"
          aria-label="Skip DNS setup and go to dashboard"
        >
          Finish DNS setup later
        </button>
        <span className="text-xs text-gray-400">Email won&apos;t auto-send until verified.</span>
      </div>
    </div>
  );
}
