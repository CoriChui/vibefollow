import { useEffect, useRef, useState } from 'react';
import { get } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { sendTestEmail } from '@/lib/settings-client';

const POLL_INTERVAL_MS = 30_000;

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

interface DnsRecordRowProps {
  label: string;
  host: string;
  valueLabel: string;
  value: string;
}

function DnsRecordRow({ label, host, valueLabel, value }: DnsRecordRowProps) {
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-2">
        <span className="w-24 shrink-0 text-xs font-medium text-gray-500 pt-0.5">Host</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{host}</span>
          <CopyButton value={host} ariaLabel={`Copy ${label} host`} />
        </div>
      </div>
      <div className="flex items-start gap-2">
        <span className="w-24 shrink-0 text-xs font-medium text-gray-500 pt-0.5">{valueLabel}</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{value}</span>
          <CopyButton value={value} ariaLabel={`Copy ${label} value`} />
        </div>
      </div>
    </div>
  );
}

interface StatusBannerProps {
  status: EmailDomain['status'];
}

function StatusBanner({ status }: StatusBannerProps) {
  // 4-state banner: waiting / verified / failed (pending_dns and trial_active both render as "waiting")
  if (status === 'verified') {
    return (
      <div
        className="flex items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-3 text-sm font-medium text-green-800"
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
        className="flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900"
        role="status"
        aria-live="polite"
      >
        <span aria-hidden="true">⚠</span>
        <span>
          Verification taking longer than expected — double-check the DNS records below match what
          your DNS provider has, then come back. We&apos;ll keep checking automatically.
        </span>
      </div>
    );
  }
  return (
    <div
      className="flex items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-4 py-3 text-sm font-medium text-blue-800"
      role="status"
      aria-live="polite"
    >
      Waiting for DNS to propagate…
    </div>
  );
}

interface TrialTestSendProps {
  projectId: string;
  domainName: string;
}

function TrialTestSend({ projectId, domainName }: TrialTestSendProps) {
  // Inline trial test-send — visible while DNS propagates so the founder gets the
  // "let me see this work end-to-end before I do DNS surgery" wow moment per the
  // strategy doc. Routes through <slug>.send.aifollowups.kaonstudio.uk until the
  // founder's own domain DKIM-verifies; trial subdomain auto-revokes on verify.
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const slug = domainName.split('.')[0];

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
    <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-4 space-y-3">
      <div>
        <span className="text-sm font-semibold text-indigo-900">
          Want to see it work while you wait?
        </span>
        <p className="mt-1 text-xs text-indigo-700">
          We can route a test send through{' '}
          <span className="font-mono font-medium">{slug}.send.aifollowups.kaonstudio.uk</span> right
          now — so you can see a real email land in your inbox before your DNS verifies. The trial
          subdomain auto-retires when your domain goes live.
        </p>
      </div>

      {sent && (
        <p className="text-sm font-medium text-green-700" role="status">
          Test email sent — check your inbox.
        </p>
      )}
      {error && (
        <p className="text-sm text-red-700" role="alert">
          {error}
        </p>
      )}

      <button
        type="button"
        onClick={() => {
          void handleTestSend();
        }}
        disabled={sending}
        className="rounded-md border border-indigo-300 bg-white px-3 py-1.5 text-sm font-medium text-indigo-700 hover:bg-indigo-50 focus:outline-none focus:ring-2 focus:ring-indigo-500 focus:ring-offset-2 disabled:opacity-50"
        aria-label="Send a trial test email"
      >
        {sending ? 'Sending…' : 'Send a test email'}
      </button>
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
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Start polling every 30s; on dkimVerified, fire onVerified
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

  // Trial mode is available while we're waiting AND while the transient subdomain
  // is still active server-side. Once verified, the subdomain is retired and the
  // celebration screen takes over (parent component routes to ScreenTrial).
  const showTrialTestSend = !domain.dkimVerified && domain.transientSendActive;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Add DNS records</h1>
        <p className="mt-1 text-sm text-gray-500">
          Add these records to your DNS provider for{' '}
          <span className="font-mono font-medium">{domain.name}</span>. DNS changes can take up to
          48 hours to propagate — we&apos;ll check automatically every 30 seconds.
        </p>
      </div>

      <StatusBanner status={domain.status} />

      {showTrialTestSend && <TrialTestSend projectId={projectId} domainName={domain.name} />}

      {/* Required records */}
      <div className="space-y-4">
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
          Required for sending
        </h2>

        {/* DKIM TXT */}
        <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-900">DKIM TXT record</span>
            <span className="text-xs text-gray-500">Type: TXT</span>
          </div>
          <DnsRecordRow
            label="DKIM"
            host={domain.dkimHost}
            valueLabel="Value"
            value={domain.dkimTextValue}
          />
        </div>

        {/* Return-Path CNAME */}
        <div className="rounded-lg border border-gray-200 bg-white p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-900">Return-Path CNAME record</span>
            <span className="text-xs text-gray-500">Type: CNAME</span>
          </div>
          <DnsRecordRow
            label="Return-Path"
            host={domain.returnPathHost}
            valueLabel="Target"
            value={domain.returnPathCNAMEValue}
          />
        </div>
      </div>

      {/* Recommended DMARC */}
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-gray-700 uppercase tracking-wide">
          Recommended, not required
        </h2>
        <div className="rounded-lg border border-dashed border-gray-200 bg-gray-50 p-4 space-y-3">
          <div className="flex items-center justify-between">
            <span className="text-sm font-semibold text-gray-700">DMARC TXT record</span>
            <span className="text-xs text-gray-500">Type: TXT</span>
          </div>
          <p className="text-xs text-gray-500">
            Improves deliverability and prevents spoofing. Add it if your DNS provider supports it.
          </p>
          <DnsRecordRow
            label="DMARC"
            host="_dmarc"
            valueLabel="Value"
            value={domain.recommendedDmarcTxt}
          />
        </div>
      </div>

      <div className="flex flex-col items-end gap-1 pt-2">
        <button
          type="button"
          onClick={onLater}
          className="text-sm text-gray-500 hover:text-gray-700 underline"
          aria-label="Skip DNS setup and go to dashboard"
        >
          Finish DNS setup later
        </button>
        <span className="text-xs text-gray-400">
          Email won&apos;t auto-send until your domain DKIM-verifies.
        </span>
      </div>
    </div>
  );
}
