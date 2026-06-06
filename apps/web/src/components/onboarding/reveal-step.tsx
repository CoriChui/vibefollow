import { useState } from 'react';
import { useNavigate } from 'react-router';
import { Button } from '@/components/ui/button';
import { useStarterEmails, useSendStarterSample } from '@/lib/hooks/starter-emails';
import { StarterEmailCard } from './starter-email-card';
import { MOMENT_ORDER } from './moment-meta';
import type { StarterMoment, StarterEmail } from '@/lib/starter-emails-client';
import { StepDots } from '@/routes/onboarding/_wizard-shell';

const placeholder = (moment: StarterMoment): StarterEmail => ({
  id: moment,
  moment,
  status: 'pending',
  subjectSamples: [],
  html: '',
  text: '',
  isFallback: false,
});

export function RevealStep({ projectId }: { projectId: string }) {
  const navigate = useNavigate();
  const { data } = useStarterEmails(projectId);
  const send = useSendStarterSample(projectId);
  const [sentMoment, setSentMoment] = useState<StarterMoment | null>(null);

  const byMoment = new Map((data ?? []).map((e) => [e.moment, e]));

  return (
    <div className="flex flex-col gap-5">
      <header className="text-center flex flex-col items-center gap-2">
        <StepDots current={2} total={7} />
        <p className="font-mono text-[11px] uppercase tracking-wide text-rust">
          Your AI got to work
        </p>
        <h1 className="font-serif text-2xl text-charcoal">Here's what it'll send your users</h1>
        <p className="text-sm text-charcoal-soft mt-1">
          Branded, in your voice — ready to go live.
        </p>
      </header>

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
