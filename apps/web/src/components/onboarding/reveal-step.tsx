import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { useStarterEmails, useSendStarterSample } from '@/lib/hooks/starter-emails';
import { useImportStatus } from '@/lib/hooks/import-status';
import { useBrandProfileOnce } from '@/lib/hooks/brand-profile-once';
import { useProductFactsOnce } from '@/lib/hooks/product-facts-once';
import { useWizardState } from '@/lib/use-wizard-state';
import { useSettings, useUpdateSettings } from '@/lib/hooks/settings';
import { getFooterSuggestions } from '@/lib/settings-client';
import { MomentTabs } from './moment-tabs';
import { StarterEmailPane } from './starter-email-pane';
import { BuildFeed } from './build-feed';
import { MOMENT_ORDER } from './moment-meta';
import type { StarterMoment, StarterEmail } from '@/lib/starter-emails-client';
import { StepDots, WizardBackLink } from '@/routes/onboarding/_wizard-shell';

const placeholder = (moment: StarterMoment): StarterEmail => ({
  id: moment,
  moment,
  status: 'pending',
  subjectSamples: [],
  html: '',
  text: '',
  isFallback: false,
});

/** How long the warm-up gap (import done → pending rows appear) may last
 *  before we stop pretending generation is in flight. */
const STALL_TIMEOUT_MS = 120_000;

export function RevealStep({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const importStatus = useImportStatus(projectId);
  const { data } = useStarterEmails(projectId);
  const send = useSendStarterSample(projectId);
  const { state: wizardState, setStep } = useWizardState(projectId);
  const brandProfileQuery = useBrandProfileOnce(projectId);
  const productFactsQuery = useProductFactsOnce(projectId, importStatus.data?.status);
  const [sentMoment, setSentMoment] = useState<StarterMoment | null>(null);

  // ── Mailing address prefill ──────────────────────────────────────────────
  // CAN-SPAM requires a physical postal address on every commercial email.
  // We prefill from the brand-scrape footer suggestions if settings is blank.
  const { data: settingsData } = useSettings(projectId);
  const updateSettings = useUpdateSettings(projectId);
  const [mailingAddress, setMailingAddress] = useState<string>('');

  useEffect(() => {
    // Only prefill when settings have loaded and the field is empty.
    if (!settingsData || settingsData.mailingAddress?.trim()) return;
    // Fire the footer-suggestions fetch once to get the candidate.
    getFooterSuggestions(projectId)
      .then((candidates) => {
        if (candidates.mailingAddress) {
          setMailingAddress(candidates.mailingAddress);
        }
      })
      .catch(() => {
        // Silently ignore — the field stays blank; the founder can fill it in Settings.
      });
  }, [projectId, settingsData]);

  // Seed the local field from settings when they first load (covers the case
  // where the founder returns to this step after already saving a value).
  useEffect(() => {
    if (settingsData?.mailingAddress) {
      setMailingAddress(settingsData.mailingAddress);
    }
  }, [settingsData]);

  function handleMailingAddressBlur() {
    // Save on blur so the field value persists regardless of how the founder
    // navigates away. Empty values are intentionally allowed — the banner in
    // DashboardLayout reminds them later (soft gate, not hard block).
    updateSettings.mutate({ mailingAddress: mailingAddress || null });
  }

  // null = founder hasn't chosen a tab → auto-select the first ready email.
  // Once they click, the choice is pinned (no yanked selection when an
  // earlier moment finishes writing in the background).
  const [activeMoment, setActiveMoment] = useState<StarterMoment | null>(null);

  // Zero rows means generation hasn't STARTED — distinct from rows in
  // `pending` (generation in flight). Rows are upserted at the top of
  // generateAll, so an empty list only ever means the brand-capture chain
  // hasn't reached starter emails (warm-up) or never will (import failed/skipped).
  const noRows = data !== undefined && data.length === 0;

  // Derive import state from live status poll. Treat undefined (loading) as
  // queued/in-flight — never show the failed empty state while the hook is
  // still fetching.
  const status = importStatus.data?.status ?? 'queued';
  const importInFlight = status === 'queued' || status === 'running';
  const importFailed = status === 'failed';
  const importSkipped = status === 'none';

  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!noRows) return;
    const t = setTimeout(() => setStalled(true), STALL_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [noRows]);

  // Show empty state only when we know generation will never start
  // (import failed/skipped) or when the stall timer fires.
  const showEmptyState = noRows && (importFailed || importSkipped || stalled);

  const byMoment = new Map((data ?? []).map((e) => [e.moment, e]));
  const firstReady = MOMENT_ORDER.find((m) => byMoment.get(m)?.status === 'ready');
  const displayMoment: StarterMoment = activeMoment ?? firstReady ?? MOMENT_ORDER[0];
  const email = byMoment.get(displayMoment) ?? placeholder(displayMoment);

  // Empty-state copy: three-way selection
  function renderEmptyStateCopy() {
    // Terminal import outcomes win over the stall copy: once the import has
    // failed or was skipped, nothing is coming — the generic "taking longer
    // than usual… waiting in Templates" line would be misleading.
    if (importFailed) {
      return (
        <>
          <p className="text-sm text-charcoal-soft max-w-[440px]">
            We couldn&apos;t read your site, so there&apos;s nothing to ground the emails in yet.
            Add knowledge base docs later in Settings → Knowledge and your starter emails will be
            generated from those.
          </p>
          {importStatus.data?.errorMessage && (
            <p className="text-xs font-mono text-charcoal-soft">{importStatus.data.errorMessage}</p>
          )}
        </>
      );
    }
    if (importSkipped) {
      // status 'none' — founder skipped the import step
      return (
        <p className="text-sm text-charcoal-soft max-w-[440px]">
          No site was imported. Add knowledge base docs later in Settings → Knowledge and your
          starter emails will be generated from those.
        </p>
      );
    }
    // stalled (in-flight but warm-up exceeded 120 s) — generation may still land
    return (
      <p className="text-sm text-charcoal-soft max-w-[440px]">
        Generation is taking longer than usual — keep going, your starter emails will be waiting in
        Templates.
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div className="self-start">
        <WizardBackLink to="/onboarding/project" label="Project" />
      </div>
      <header className="text-center flex flex-col items-center gap-2">
        <StepDots current={2} total={2} />
        <p className="font-mono text-[11px] uppercase tracking-wide text-rust">
          Your AI got to work
        </p>
        <h1 className="font-serif text-2xl text-charcoal">Here's what it'll send your users</h1>
        <p className="text-sm text-charcoal-soft mt-1">
          Branded, in your voice — ready to go live. Writing usually takes about a minute.
        </p>
      </header>

      {showEmptyState ? (
        <div className="rounded-card border-[1.5px] border-line bg-paper px-6 py-10 text-center flex flex-col items-center gap-3">
          <p className="font-serif text-lg text-charcoal">Previews aren't ready yet</p>
          {renderEmptyStateCopy()}
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <MomentTabs byMoment={byMoment} active={displayMoment} onSelect={setActiveMoment} />
          <StarterEmailPane
            email={email}
            sending={send.isPending && send.variables === displayMoment}
            onSend={() => {
              send.mutate(displayMoment, { onSuccess: () => setSentMoment(displayMoment) });
            }}
            pendingLabel={importInFlight ? 'Reading your site…' : 'Writing your email…'}
            pendingContent={
              <BuildFeed
                homepageUrl={wizardState.scratch.homepageUrl ?? null}
                importStatus={importStatus.data?.status ?? 'queued'}
                brandProfile={brandProfileQuery.data?.active ?? null}
                productFacts={productFactsQuery.data ?? null}
                starterEmails={data ?? []}
              />
            }
          />
        </div>
      )}

      {sentMoment && (
        <p className="text-center text-sm text-teal-deep">Sent to your inbox — check your email.</p>
      )}

      {send.isError && <p className="text-center text-sm text-rust">Couldn't send — try again.</p>}

      {/* Mailing address — CAN-SPAM compliance field. Prefilled from the
          brand scrape when settings are blank. Saved on blur so the founder
          doesn't need to take any extra action. */}
      <div className="space-y-1">
        <Label htmlFor="onboarding-mailing-address">Mailing address</Label>
        <Textarea
          id="onboarding-mailing-address"
          placeholder="123 Main St, Springfield, IL 62701, USA"
          value={mailingAddress}
          onChange={(e) => setMailingAddress(e.target.value)}
          onBlur={handleMailingAddressBlur}
          rows={3}
          data-testid="onboarding-mailing-address"
        />
        <p className="text-[12px] text-charcoal-soft">
          Used in your email footer — required by law to send.
        </p>
      </div>

      <div className="flex justify-center">
        <Button
          onClick={() => {
            setStep(2);
            void navigate('/projects/dashboard');
          }}
        >
          Go to your dashboard
        </Button>
      </div>
    </div>
  );
}
