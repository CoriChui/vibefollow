import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useStarterEmails, useSendStarterSample } from '@/lib/hooks/starter-emails';
import { useWizardState } from '@/lib/use-wizard-state';
import { StarterEmailCard } from './starter-email-card';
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
  const { state } = useWizardState(projectId);
  const { data } = useStarterEmails(projectId);
  const send = useSendStarterSample(projectId);
  const [sentMoment, setSentMoment] = useState<StarterMoment | null>(null);

  // Zero rows means generation hasn't STARTED — distinct from rows in
  // `pending` (generation in flight). Rows are upserted at the top of
  // generateAll, so an empty list only ever means the brand-capture chain
  // hasn't reached starter emails (warm-up) or never will (import failed).
  const noRows = data !== undefined && data.length === 0;

  // Import success leaves productFacts in the wizard scratch; without it the
  // generation chain never starts and the skeletons would spin forever.
  const importSucceeded = Boolean(state.scratch.productFacts);

  const [stalled, setStalled] = useState(false);
  useEffect(() => {
    if (!noRows) return;
    const t = setTimeout(() => setStalled(true), STALL_TIMEOUT_MS);
    return () => clearTimeout(t);
  }, [noRows]);

  const showEmptyState = noRows && (!importSucceeded || stalled);

  const byMoment = new Map((data ?? []).map((e) => [e.moment, e]));

  return (
    <div className="flex flex-col gap-5">
      <div className="self-start">
        <WizardBackLink to="/onboarding/project" label="Project" />
      </div>
      <header className="text-center flex flex-col items-center gap-2">
        <StepDots current={2} total={7} />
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
          <p className="text-sm text-charcoal-soft max-w-[440px]">
            {importSucceeded
              ? 'Generation is taking longer than usual — keep going, your starter emails will be waiting in Templates.'
              : "We couldn't read your site, so there's nothing to ground the emails in yet. Add knowledge base docs on the next step and your starter emails will be generated from those."}
          </p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {MOMENT_ORDER.map((moment) => {
            const email = byMoment.get(moment) ?? placeholder(moment);
            return (
              <StarterEmailCard
                key={moment}
                email={email}
                sending={send.isPending && send.variables === moment}
                onSend={() => {
                  send.mutate(moment, { onSuccess: () => setSentMoment(moment) });
                }}
              />
            );
          })}
        </div>
      )}

      {sentMoment && (
        <p className="text-center text-sm text-teal-deep">Sent to your inbox — check your email.</p>
      )}

      {send.isError && <p className="text-center text-sm text-rust">Couldn't send — try again.</p>}

      <div className="flex justify-center">
        <Button onClick={() => navigate('/onboarding/kb')}>Continue</Button>
      </div>
    </div>
  );
}
