/**
 * AICopilotPane — the right-side ~280px column. Replaces the prior
 * triplet of duplicate stat tiles (Pending drafts / Last replies /
 * Recent auto-sends) with a single vertical "the AI is talking to you"
 * surface.
 *
 * The pane shows ONE primary advisory line at the top — the highest
 * priority thing the AI thinks the founder should know right now —
 * followed by a small list of secondary lines. All copy is phrased
 * as the AI talking, not the dashboard reporting:
 *
 *   primary   "Domain not verified yet — 2 min to fix"
 *   primary   "I see 47 trial users dormant — voice a re-engagement?"
 *   primary   "Nothing for you. The AI is watching."
 *
 * Data sources (composed client-side, no new endpoints):
 *   - insights      (rust-urgent, teal-recommendation)
 *   - drafts pending (countdown when one is close to auto-send)
 *   - audiences     (counts → "I see N users …")
 *   - replies feed  (recent tone-classified lines)
 *
 * Priority order: urgent insights > recurring drafts about to send >
 * recommendation insights > audience nudges > quiet state.
 */

import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { DateTime } from 'luxon';
import { listInsights, type Insight } from '@/lib/insights-client';
import { listDrafts, type Draft } from '@/lib/drafts-client';
import { listReplies, type Reply } from '@/lib/replies-client';
import { listAudiences, type Audience } from '@/lib/api/audiences';
import { Card } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

interface Props {
  projectId: string;
}

interface AdvisoryLine {
  id: string;
  tone: 'urgent' | 'nudge' | 'quiet';
  title: string;
  body?: string;
  cta?: { label: string; href: string };
}

const MS_PER_MIN = 60_000;
const SOON_THRESHOLD_MS = 60 * MS_PER_MIN;

function buildAdvisory({
  insights,
  drafts,
  audiences,
}: {
  insights: Insight[];
  drafts: Draft[];
  audiences: Audience[];
}): AdvisoryLine[] {
  const lines: AdvisoryLine[] = [];

  // 1. Urgent insights — always come first.
  for (const ins of insights.filter((i) => i.severity === 'urgent')) {
    lines.push({
      id: `insight-${ins.id}`,
      tone: 'urgent',
      title: ins.title,
      body: ins.body,
      cta:
        ins.action?.kind === 'route'
          ? { label: ins.action.label, href: ins.action.route }
          : undefined,
    });
  }

  // 2. Soon-to-send drafts — anything with a deadline in the next hour.
  const now = Date.now();
  const soon = drafts
    .filter((d) => d.deadlineAt && new Date(d.deadlineAt).getTime() - now < SOON_THRESHOLD_MS)
    .slice(0, 1);
  for (const d of soon) {
    const minsLeft = Math.max(0, Math.round((new Date(d.deadlineAt).getTime() - now) / MS_PER_MIN));
    lines.push({
      id: `draft-${d.id}`,
      tone: 'nudge',
      title: minsLeft === 0 ? 'A draft is sending right now.' : `A draft sends in ${minsLeft}m.`,
      body: d.subject ? `"${d.subject}" — review before autopilot delivers it.` : undefined,
      cta: { label: 'Review', href: `/projects/queue?status=pending` },
    });
  }

  // 3. Recommendation insights.
  for (const ins of insights.filter((i) => i.severity === 'recommendation')) {
    lines.push({
      id: `insight-${ins.id}`,
      tone: 'nudge',
      title: ins.title,
      body: ins.body,
      cta:
        ins.action?.kind === 'route'
          ? { label: ins.action.label, href: ins.action.route }
          : undefined,
    });
  }

  // 4. Audience nudges — pick the largest audience with cached_count > 0
  //    and frame as a voice-campaign prompt.
  const populated = audiences
    .filter((a) => typeof a.cachedCount === 'number' && (a.cachedCount ?? 0) > 0)
    .sort((a, b) => (b.cachedCount ?? 0) - (a.cachedCount ?? 0));
  if (populated.length > 0) {
    const top = populated[0];
    lines.push({
      id: `audience-${top.id}`,
      tone: 'nudge',
      title: `I see ${top.cachedCount} users in "${top.name}".`,
      body: 'Hold the mic and voice a campaign for them.',
    });
  }

  // 5. Quiet state — the AI tells the founder there's nothing.
  if (lines.length === 0) {
    lines.push({
      id: 'quiet',
      tone: 'quiet',
      title: 'Nothing for you right now.',
      body: 'The AI is watching events as they come in.',
    });
  }

  return lines;
}

export function AICopilotPane({ projectId }: Props) {
  const [insights, setInsights] = useState<Insight[]>([]);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [audiences, setAudiences] = useState<Audience[]>([]);
  const [replies, setReplies] = useState<Reply[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    void Promise.allSettled([
      listInsights(projectId),
      listDrafts(projectId, { status: 'pending', limit: 5 }),
      listAudiences(projectId),
      listReplies(projectId, { limit: 3 }),
    ]).then(([insightsRes, draftsRes, audiencesRes, repliesRes]) => {
      if (cancelled) return;
      if (insightsRes.status === 'fulfilled') setInsights(insightsRes.value);
      if (draftsRes.status === 'fulfilled') setDrafts(draftsRes.value.data);
      if (audiencesRes.status === 'fulfilled') setAudiences(audiencesRes.value);
      if (repliesRes.status === 'fulfilled') setReplies(repliesRes.value.data);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const advisory = buildAdvisory({ insights, drafts, audiences });
  const primary = advisory[0];
  const secondary = advisory.slice(1, 4);

  return (
    <aside
      aria-label="AI co-pilot"
      data-testid="ai-copilot-pane"
      // Mission-control band — rail floats next to the hero card.
      // Soft shadow + slight cards-have-shadow polish so it reads as
      // an independent surface, not part of the page's main column.
      className="hidden lg:flex flex-col gap-3 w-[280px] flex-none [&>*]:shadow-[0_6px_20px_-12px_rgba(20,20,20,0.18)]"
    >
      {/* Primary advisory line — the AI's headline message. */}
      <Card
        variant="paper"
        className={`p-5 border-l-[3px] ${
          primary?.tone === 'urgent'
            ? 'border-l-rust'
            : primary?.tone === 'nudge'
              ? 'border-l-teal-deep'
              : 'border-l-line'
        }`}
      >
        <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft mb-2">
          AI co-pilot
        </div>
        {loading ? (
          <Skeleton className="h-[60px] w-full" />
        ) : (
          <>
            <p className="font-serif font-bold text-[18px] leading-tight text-charcoal">
              {primary.title}
            </p>
            {primary.body && (
              <p className="mt-2 text-[12px] leading-relaxed text-charcoal-soft">{primary.body}</p>
            )}
            {primary.cta && (
              <Link
                to={primary.cta.href}
                className="mt-3 inline-flex items-center gap-1 font-mono text-[11px] uppercase tracking-[0.18em] text-rust hover:text-rust/80 no-underline"
              >
                {primary.cta.label} →
              </Link>
            )}
          </>
        )}
      </Card>

      {/* Secondary lines — quieter; same voice. */}
      {!loading && secondary.length > 0 && (
        <ul className="space-y-2" aria-label="More advisories">
          {secondary.map((line) => (
            <li key={line.id}>
              <Card variant="paper" className="p-4">
                <p className="text-[13px] font-medium text-charcoal leading-snug">{line.title}</p>
                {line.cta && (
                  <Link
                    to={line.cta.href}
                    className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft hover:text-charcoal no-underline"
                  >
                    {line.cta.label} →
                  </Link>
                )}
              </Card>
            </li>
          ))}
        </ul>
      )}

      {/* Last reply (if any) — small, monochrome, signature line. */}
      {!loading && replies.length > 0 && (
        <Card variant="paper" className="p-4">
          <div className="font-mono text-[10px] uppercase tracking-[0.22em] text-charcoal-soft mb-2">
            Last reply
          </div>
          <div className="flex items-start gap-2">
            <ToneDot tone={replies[0].tone} />
            <div className="min-w-0 flex-1">
              <div className="text-[12px] font-medium text-charcoal truncate">
                {replies[0].fromEmail}
              </div>
              <div className="text-[10px] font-mono text-charcoal-soft">
                {DateTime.fromISO(replies[0].receivedAt).toRelative() ?? '—'}
              </div>
            </div>
          </div>
        </Card>
      )}
    </aside>
  );
}

function ToneDot({ tone }: { tone: Reply['tone'] }) {
  const cfg = tone === 'positive' ? 'bg-teal' : tone === 'negative' ? 'bg-rust' : 'bg-line';
  return (
    <span
      aria-label={tone ?? 'neutral'}
      className={`flex-none w-2 h-2 rounded-full mt-[5px] ${cfg}`}
    />
  );
}
