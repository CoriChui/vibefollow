/**
 * VoiceFineTuneSection — Scale-tier feature surface in Settings → Content.
 *
 * Lets the founder upload a CSV of past sent emails (`subject,body`
 * columns), runs the corpus through the backend analyzer, and renders the
 * resulting voice profile (register, openers, signoffs, idioms, etc.).
 * Subsequent draft generation auto-injects the profile into the LLM prompt.
 *
 * Plan-gated server-side (402 plan_upgrade_required for trial/startup/growing).
 * The UI surfaces that error message verbatim, so non-Scale founders see a
 * clean upgrade hint instead of a generic failure.
 */

import { useEffect, useRef, useState } from 'react';
import {
  clearVoiceFineTune,
  getVoiceFineTune,
  parseCsv,
  uploadVoiceCorpus,
  type VoiceFineTuneProfile,
  type VoiceFineTuneState,
} from '@/lib/voice-fine-tune-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill } from '@/components/ui/badge';
import { DateTime } from 'luxon';

interface Props {
  projectId: string;
}

export function VoiceFineTuneSection({ projectId }: Props) {
  const [state, setState] = useState<VoiceFineTuneState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [parsedCount, setParsedCount] = useState<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void getVoiceFineTune(projectId)
      .then((s) => {
        if (!cancelled) setState(s);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  async function handleFile(file: File): Promise<void> {
    setError(null);
    setParsedCount(null);
    const text = await file.text();
    const samples = parseCsv(text);
    if (samples.length === 0) {
      setError(
        'Could not parse the CSV — expected a header row with "subject" and "body" columns.',
      );
      return;
    }
    setParsedCount(samples.length);
    setBusy(true);
    try {
      const result = await uploadVoiceCorpus(projectId, samples);
      setState({
        profile: result.profile,
        sampleCount: result.sampleCount,
        analyzedAt: result.analyzedAt,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function handleClear(): Promise<void> {
    if (!confirm('Clear the voice profile? Future drafts revert to the generic voice.')) return;
    setBusy(true);
    try {
      await clearVoiceFineTune(projectId);
      setState({ profile: null, sampleCount: null, analyzedAt: null });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  const profile = state?.profile ?? null;
  const analyzed = state?.analyzedAt ? DateTime.fromISO(state.analyzedAt) : null;

  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <header className="space-y-2">
        <Eyebrow tone="rust" prefix="arrow">
          Voice fine-tune
        </Eyebrow>
        <h3 className="font-serif font-bold text-[22px] tracking-[-0.02em]">
          Train the AI on your past emails
        </h3>
        <p className="text-sm text-charcoal-soft max-w-[640px]">
          Upload a CSV of 5–200 of your past sent emails. We analyze your register, openers,
          signoffs, idioms, and punctuation habits, then inject that voice into every autopilot
          draft. Scale plan feature.
        </p>
      </header>

      {error !== null && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="text-sm text-charcoal-soft">Loading…</p>
      ) : profile ? (
        <VoiceProfileView profile={profile} />
      ) : (
        <p className="text-sm text-charcoal-soft">No voice profile trained yet.</p>
      )}

      {profile && analyzed && (
        <p className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
          Trained on {state?.sampleCount ?? '?'} emails ·{' '}
          {analyzed.toLocaleString(DateTime.DATE_MED)}
        </p>
      )}

      <div className="flex flex-wrap gap-3 items-center pt-2 border-t-[1px] border-line">
        <input
          ref={fileInputRef}
          type="file"
          accept=".csv,text/csv"
          // TODO(ui-primitive): file inputs have no custom primitive yet —
          // safe to keep native here per CLAUDE.md's exception list.
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFile(f);
          }}
          disabled={busy}
          className="text-sm"
          aria-label="Upload CSV of past emails"
        />
        {profile && (
          <Button
            variant="outline"
            size="sm"
            onClick={() => void handleClear()}
            disabled={busy}
            className="border-rust text-rust hover:bg-rust/5"
          >
            Clear profile
          </Button>
        )}
        {busy && (
          <span className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
            {parsedCount ? `Analyzing ${Math.min(parsedCount, 50)} emails…` : 'Working…'}
          </span>
        )}
      </div>

      <details className="text-[12px] text-charcoal-soft">
        <summary className="cursor-pointer text-charcoal">CSV format</summary>
        <pre className="font-mono mt-2 p-3 bg-cream-warm rounded border-[1.5px] border-line overflow-x-auto">
          {`subject,body
"Welcome to Acme","Hey there — thanks for signing up..."
"Day 3 check-in","Hi {name}, hope you're getting some value..."`}
        </pre>
      </details>
    </Card>
  );
}

function VoiceProfileView({ profile }: { profile: VoiceFineTuneProfile }) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-charcoal">{profile.summary}</p>
      <div className="grid grid-cols-2 md:grid-cols-3 gap-4 text-[12px]">
        <Stat label="Register" value={<Pill variant="approved">{profile.register}</Pill>} />
        <Stat label="Avg sentence" value={<span>~{profile.avgSentenceWords} words</span>} />
        <Stat
          label="Em-dash habit"
          value={<Pill variant="approved">{profile.punctuation.emDashHabit}</Pill>}
        />
      </div>
      {profile.openers.length > 0 && <List label="Openers" items={profile.openers} />}
      {profile.signoffs.length > 0 && <List label="Signoffs" items={profile.signoffs} />}
      {profile.idioms.length > 0 && <List label="Idioms" items={profile.idioms} />}
      {profile.dosAndDonts.dos.length > 0 && (
        <List label="Do" items={profile.dosAndDonts.dos} tone="teal" />
      )}
      {profile.dosAndDonts.donts.length > 0 && (
        <List label="Don't" items={profile.dosAndDonts.donts} tone="rust" />
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
        {label}
      </div>
      <div>{value}</div>
    </div>
  );
}

function List({
  label,
  items,
  tone = 'teal',
}: {
  label: string;
  items: string[];
  tone?: 'teal' | 'rust';
}) {
  return (
    <div className="space-y-1">
      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
        {label}
      </div>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((s, i) => (
          <li key={`${label}-${i}`}>
            <span
              className={`inline-block text-[12px] px-2 py-0.5 rounded-pill border-[1.5px] ${
                tone === 'teal'
                  ? 'text-teal-deep border-teal bg-teal/10'
                  : 'text-rust border-rust bg-orange/10'
              }`}
            >
              {s}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
