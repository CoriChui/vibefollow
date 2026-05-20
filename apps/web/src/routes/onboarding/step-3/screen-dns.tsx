import { useEffect, useRef, useState } from 'react';
import { get, recheck } from '@/lib/email-domain-client';
import type { EmailDomain } from '@/lib/email-domain-client';
import { sendTestEmail } from '@/lib/settings-client';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { DnsRow } from '@/components/ui/dns-row';
import { DnsRecordCard } from '@/components/mobile/dns-record-card';
import { useIsBelow } from '@/lib/viewport';
import { StepDots, WizardBackLink } from '../_wizard-shell';
import { SenderIdentityCard } from './sender-identity-card';

const POLL_INTERVAL_MS = 30_000;

interface StatusBannerProps {
  status: EmailDomain['status'];
}

function StatusBanner({ status }: StatusBannerProps) {
  if (status === 'verified') {
    return (
      <div
        className="flex items-center gap-2 rounded-card border border-teal/40 bg-teal/10 px-4 py-2.5 text-sm font-medium text-teal-deep"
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
        className="flex items-start gap-2 rounded-card border border-mustard/40 bg-mustard/10 px-4 py-2.5 text-sm text-charcoal"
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
      className="flex items-center gap-2 rounded-card border border-line bg-paper px-4 py-2.5 text-sm text-charcoal-soft"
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
      <Button
        type="button"
        variant="default"
        onClick={() => {
          void handleTestSend();
        }}
        disabled={sending}
        aria-label="Send a trial test email"
      >
        {sending ? 'Sending…' : sent ? 'Sent — check your inbox' : 'Send a test email'}
      </Button>
      {error ? (
        <span className="text-xs text-rust" role="alert">
          {error}
        </span>
      ) : !sent ? (
        <span className="text-xs text-charcoal-soft">See it work before touching DNS</span>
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
  const isMobile = useIsBelow('md');
  const [domain, setDomain] = useState<EmailDomain>(initialDomain);
  const [showDmarc, setShowDmarc] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [recheckError, setRecheckError] = useState<string | null>(null);
  const intervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // Manual "verify now" — useful when DNS has propagated faster than the
  // 30s poll cycle, or when the founder is impatient. Triggers an
  // immediate Postmark verify probe via /email-domain/recheck and refreshes
  // local state with the result.
  async function handleRecheckNow(): Promise<void> {
    setRecheckError(null);
    setRechecking(true);
    try {
      await recheck(projectId);
      const updated = await get(projectId);
      if (updated) {
        setDomain(updated);
        if (updated.dkimVerified) onVerified();
      }
    } catch (err) {
      setRecheckError(err instanceof Error ? err.message : 'Re-check failed');
    } finally {
      setRechecking(false);
    }
  }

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
  }, [projectId]); // intentional: onVerified is a stable callback prop

  const showTestSend = !domain.dkimVerified && domain.transientSendActive;

  return (
    <div className="space-y-5">
      <div className="mb-2">
        <WizardBackLink to="/onboarding/kb" label="Knowledge base" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 03 / 05 — Sending domain
      </Eyebrow>
      <div className="flex items-start justify-between gap-4">
        <div className="flex-1">
          <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
            Send from <em className="font-fraunces-display-soft italic text-orange">your</em> own
            domain.
          </h2>
          <p className="text-charcoal-soft text-base mb-6 max-w-[540px]">
            For <span className="font-mono font-medium">{domain.name}</span>. We&apos;ll check
            automatically every 30 seconds.
          </p>
        </div>
        {showTestSend && <TestSendButton projectId={projectId} />}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <StatusBanner status={domain.status} />
        {!domain.dkimVerified && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleRecheckNow()}
            disabled={rechecking}
            aria-label="Re-check DNS verification now"
          >
            {rechecking ? 'Checking…' : '↻ Re-check now'}
          </Button>
        )}
      </div>
      {recheckError && (
        <p className="text-sm text-rust" role="alert">
          {recheckError}
        </p>
      )}

      {/* DNS records.
          `parentDomain` strips the project's zone from the displayed
          hostname so the copy buttons only surface the relative prefix
          (e.g. `pm-bounces` rather than `pm-bounces.startclaw.ai`). Modern
          DNS UIs (Cloudflare, Namecheap, GoDaddy) auto-append the zone to
          the host field; the FQDN there causes the doubled-suffix gotcha.
          At <md we stack two <DnsRecordCard>s with always-visible copy
          buttons; at md+ the original table layout is preserved. */}
      {isMobile ? (
        <div className="space-y-3">
          <DnsRecordCard
            type="TXT"
            name={domain.dkimHost}
            parentDomain={domain.name}
            value={domain.dkimTextValue}
            status={domain.dkimVerified ? 'verified' : 'pending'}
          />
          <DnsRecordCard
            type="CNAME"
            name={domain.returnPathHost}
            parentDomain={domain.name}
            value={domain.returnPathCNAMEValue}
            status={domain.dkimVerified ? 'verified' : 'pending'}
          />
        </div>
      ) : (
        <div className="rounded-card border-[1.5px] border-charcoal overflow-hidden">
          <DnsRow
            type="TXT"
            name={domain.dkimHost}
            parentDomain={domain.name}
            value={domain.dkimTextValue}
            status={domain.dkimVerified ? 'verified' : 'pending'}
          />
          <DnsRow
            type="CNAME"
            name={domain.returnPathHost}
            parentDomain={domain.name}
            value={domain.returnPathCNAMEValue}
            status={domain.dkimVerified ? 'verified' : 'pending'}
          />
        </div>
      )}

      {/* Sender prefix + reply-to remain editable while DNS propagates so a
          founder past the domain-entry sub-screen can still adjust them. */}
      <SenderIdentityCard projectId={projectId} domainName={domain.name} />

      {/* Optional DMARC */}
      <div>
        <button
          type="button"
          onClick={() => setShowDmarc((s) => !s)}
          className="text-sm text-charcoal-soft hover:text-charcoal"
          aria-label={showDmarc ? 'Hide optional DMARC record' : 'Show optional DMARC record'}
          aria-expanded={showDmarc}
        >
          {showDmarc ? '▾' : '▸'} Optional: DMARC record (improves deliverability)
        </button>
        {showDmarc &&
          (isMobile ? (
            <div className="mt-3">
              <DnsRecordCard
                type="TXT"
                name="_dmarc"
                parentDomain={domain.name}
                value={domain.recommendedDmarcTxt}
                status="pending"
              />
            </div>
          ) : (
            <div className="mt-2 rounded-card border-[1.5px] border-charcoal overflow-hidden">
              <DnsRow
                type="TXT"
                name="_dmarc"
                value={domain.recommendedDmarcTxt}
                status="pending"
              />
            </div>
          ))}
      </div>

      {/* R28: polling already auto-advances on DKIM verify, so the
          "Finish DNS setup later" affordance was competing for attention
          with no real founder need. Demote to a small tertiary link with
          no extra warning text — kept reachable for the founder whose
          DNS provider takes hours/days, but no longer a primary action. */}
      <footer className="flex justify-between items-center pt-6 mt-4 border-t-[1.5px] border-line">
        <StepDots current={3} total={5} />
        <button
          type="button"
          onClick={onLater}
          title="Polling continues. Autopilot stays gated until DKIM verifies."
          className="font-mono text-[11px] text-charcoal-soft hover:text-charcoal"
          aria-label="Come back to DNS verification later"
        >
          I'll come back to this →
        </button>
      </footer>
    </div>
  );
}
