/**
 * BuildFeed — live build checklist shown while the reveal pane is pending.
 *
 * Polling lives in reveal-step; this component renders an ordered stepper:
 * done → active (first incomplete) → upcoming.
 *
 * It is NOT fully stateless: it keeps a small `revealedCount` so that when a
 * single poll tick unlocks several lines at once (e.g. both the site-read and
 * brand lines become data-done at ~2 s), they cascade in one-at-a-time rather
 * than flipping ✓ simultaneously. Two display rules keep the stepper honest:
 *   1. Monotone gating — a line displays as done only once it AND every line
 *      before it is data-done. Early data on a later line waits its turn.
 *   2. Cascade — `revealedCount` advances at most one line per ~400 ms toward
 *      the gated displayable-done count.
 * Truthfulness is preserved because a line's artifact appears the instant the
 * line is allowed to flip — we never claim "done" before the data exists.
 */
import { useEffect, useRef, useState } from 'react';
import type { BrandProfile } from '@/lib/brand-profile-client';
import type { ProductFacts, ImportStatus } from '@/lib/onboarding-client';
import type { StarterEmail } from '@/lib/starter-emails-client';

export interface BuildFeedProps {
  homepageUrl: string | null;
  importStatus: ImportStatus['status'];
  brandProfile: BrandProfile | null;
  productFacts: ProductFacts | null;
  starterEmails: StarterEmail[];
}

// ── helpers ───────────────────────────────────────────────────────────────────

function stripScheme(url: string | null): string {
  if (!url) return 'your site';
  return url.replace(/^https?:\/\//, '').replace(/\/$/, '') || 'your site';
}

function pluralize(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

// ── sub-components ────────────────────────────────────────────────────────────

type StepState = 'done' | 'active' | 'upcoming';

/**
 * Step indicator with a cross-fade between states. A single fixed-size box
 * stacks three layers (hollow dot / active ring+dot / ✓); we fade the
 * non-current layers out and the current one in so a state flip reads as a
 * soft cross-fade rather than a hard swap. The active ring still spins via
 * the existing `orbit` keyframe. All motion is behind `motion-safe:`; under
 * reduced motion the layers snap (opacity has no transition class then).
 */
function StepIndicator({ state }: { state: StepState }) {
  const isDone = state === 'done';
  const isActive = state === 'active';
  const isUpcoming = state === 'upcoming';

  // Base layer styling: each layer is absolutely positioned and cross-fades.
  const layer = 'absolute inset-0 transition-opacity motion-safe:duration-150';

  return (
    <span
      aria-hidden="true"
      className="relative inline-flex h-4 w-4 flex-shrink-0 items-center justify-center"
      {...(isActive ? { 'data-testid': 'active-indicator' } : {})}
    >
      {/* Upcoming: hollow circle */}
      <span
        className={[
          layer,
          'rounded-full border border-charcoal-soft/30',
          isUpcoming ? 'opacity-100' : 'opacity-0',
        ].join(' ')}
      />

      {/* Active: spinning ring + static centre dot */}
      <span
        className={[
          layer,
          'inline-flex items-center justify-center',
          isActive ? 'opacity-100' : 'opacity-0',
        ].join(' ')}
      >
        {/* Orange = the wizard's "active step" color (StepDots current pill).
            Rust is reserved for errors — a rust dot here read as a failure. */}
        <span className="absolute h-1.5 w-1.5 rounded-full bg-orange" />
        <span
          className={[
            'absolute inset-0 rounded-full border border-orange/50',
            'motion-safe:animate-orbit',
            'motion-safe:[clip-path:inset(0_50%_0_0)]',
          ].join(' ')}
        />
      </span>

      {/* Done: checkmark — fades + zooms in as the active layer fades out */}
      <span
        className={[
          layer,
          'inline-flex items-center justify-center font-mono text-xs leading-none text-teal-deep',
          'motion-safe:transition-transform',
          isDone ? 'opacity-100 scale-100' : 'opacity-0 motion-safe:scale-75',
        ].join(' ')}
      >
        ✓
      </span>
    </span>
  );
}

/** Per-line mount-entrance delay classes (line i fades in ~i*100ms later). */
const ENTRANCE_DELAY = [
  '',
  'motion-safe:delay-100',
  'motion-safe:delay-200',
  'motion-safe:delay-300',
];

function FeedLine({
  index,
  state,
  inFlightLabel,
  doneLabel,
  artifact,
  label,
}: {
  index: number;
  state: StepState;
  inFlightLabel: string;
  doneLabel: string;
  artifact?: React.ReactNode;
  /** Optional custom label node (e.g. an animated counter). Falls back to text. */
  label?: React.ReactNode;
}) {
  const isDone = state === 'done';
  const isActive = state === 'active';
  const isUpcoming = state === 'upcoming';

  return (
    <div
      className={[
        'flex flex-col gap-2',
        // Whole-line opacity (upcoming dim) cross-fades smoothly.
        'transition-opacity duration-300',
        isUpcoming ? 'opacity-40' : 'opacity-100',
        // Staggered mount entrance — feed fills in, doesn't pop as a block.
        'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1',
        'motion-safe:duration-500',
        ENTRANCE_DELAY[index] ?? '',
      ].join(' ')}
    >
      <div className="flex items-center gap-3">
        <StepIndicator state={state} />
        <span
          className={[
            'font-mono text-sm uppercase tracking-wide',
            isDone ? 'text-charcoal' : 'text-charcoal-soft',
            // Active label breathes gently (custom keyframe, 0.65→1→0.65).
            isActive ? 'motion-safe:animate-breathe' : '',
          ].join(' ')}
        >
          {isDone ? doneLabel : (label ?? inFlightLabel)}
        </span>
      </div>

      {/* Artifact row: only visible when done; animates in without layout jump.
          grid-rows transitions height 0→auto; the inner content gets a softer,
          slightly longer fade+rise on top. */}
      <div
        className={[
          'grid overflow-hidden pl-7',
          'transition-[grid-template-rows] duration-300 ease-out',
          isDone && artifact ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        ].join(' ')}
      >
        <div className="min-h-0">
          {isDone && artifact && (
            <div
              className={[
                'pb-0.5',
                'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2',
                'motion-safe:duration-[400ms] motion-safe:ease-out',
              ].join(' ')}
            >
              {artifact}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function PaletteSwatches({ palette }: { palette: BrandProfile['palette'] }) {
  const swatches = [palette.primary, palette.secondary, palette.accent, palette.neutral];
  return (
    <div className="flex gap-1.5 items-center">
      {swatches.map((hex, i) => (
        <span
          key={hex}
          className={[
            'inline-block w-5 h-5 rounded-chip border border-line',
            // Staggered fade-in for each swatch
            'motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-75',
            i === 0 && 'motion-safe:duration-200',
            i === 1 && 'motion-safe:duration-300 motion-safe:delay-75',
            i === 2 && 'motion-safe:duration-300 motion-safe:delay-100',
            i === 3 && 'motion-safe:duration-300 motion-safe:delay-150',
          ]
            .filter(Boolean)
            .join(' ')}
          style={{ backgroundColor: hex }}
          aria-label={hex}
        />
      ))}
    </div>
  );
}

function ToneWords({ tone }: { tone: string[] }) {
  const words = tone.slice(0, 3).join(' · ');
  if (!words) return null;
  return <span className="font-mono text-xs text-charcoal-soft">{words}</span>;
}

function BrandArtifact({ profile }: { profile: BrandProfile }) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <PaletteSwatches palette={profile.palette} />
      <ToneWords tone={profile.voiceTokens.tone} />
    </div>
  );
}

function ProductArtifact({ facts }: { facts: ProductFacts }) {
  const featureCount = pluralize(facts.features.length, 'feature', 'features');
  const planCount = pluralize(facts.tariffs.length, 'plan', 'plans');
  return (
    <span className="font-mono text-xs text-charcoal-soft">
      {facts.product_name} · {featureCount} · {planCount}
    </span>
  );
}

/**
 * Live "n of 3 ready" counter for the emails line. Keying the count span by
 * `ready` re-mounts it each increment so the `count-tick` keyframe replays —
 * a quick fade-through + scale tick so progress feels live.
 */
function EmailsCounterLabel({ ready }: { ready: number }) {
  // A literal space sits BETWEEN the spans so the accessible/queryable text
  // reads "n of 3 ready" as one phrase even though the number is its own
  // animatable element.
  return (
    <span>
      <span key={ready} className="inline-block tabular-nums motion-safe:animate-count-tick">
        {ready}
      </span>{' '}
      of 3 ready
    </span>
  );
}

// ── main component ────────────────────────────────────────────────────────────

/** Delay between each line's reveal when several unlock on the same tick. */
const CASCADE_STEP_MS = 400;

export function BuildFeed({
  homepageUrl,
  importStatus,
  brandProfile,
  productFacts,
  starterEmails,
}: BuildFeedProps) {
  const domain = stripScheme(homepageUrl);

  // Line 1 ("Reading your site") is honestly done the moment ANY downstream
  // job that had to read the site succeeds — the brand-capture job fetched and
  // read the site, so a brand profile implies the site has been read. This
  // alone makes completion order 1→2→3→4 with real timings.
  const readingDone = importStatus === 'ready' || productFacts != null || brandProfile != null;
  const brandDone = brandProfile != null;
  const productDone = productFacts != null;

  const readyEmails = starterEmails.filter((e) => e.status === 'ready').length;
  const emailsDone = readyEmails >= 3;

  // Raw data-done flags, in stepper order.
  const doneFlags = [readingDone, brandDone, productDone, emailsDone];

  // Monotone gating: a line is *displayable* as done only when it and every
  // prior line are data-done. The displayable-done count is the length of the
  // leading run of trues.
  let gatedDoneCount = 0;
  for (const flag of doneFlags) {
    if (!flag) break;
    gatedDoneCount += 1;
  }

  // Cascade: advance `revealedCount` one line at a time toward gatedDoneCount.
  // Seed from whatever is already displayable at mount so a remount/refresh
  // with data already loaded shows it instantly (no fake cascade); the stagger
  // only applies to lines that unlock *after* mount, which is the real flow
  // (the feed mounts empty and fills as polls land).
  const [revealedCount, setRevealedCount] = useState(() => gatedDoneCount);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (revealedCount >= gatedDoneCount) return;
    timerRef.current = setTimeout(() => {
      setRevealedCount((c) => Math.min(c + 1, gatedDoneCount));
    }, CASCADE_STEP_MS);
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [revealedCount, gatedDoneCount]);

  // If data ever recedes (shouldn't in practice), don't strand revealedCount
  // ahead of what's displayable.
  const shownDone = Math.min(revealedCount, gatedDoneCount);

  // Map each line index to a stepper state. Lines [0, shownDone) are done; the
  // next line is active; the rest are upcoming.
  function stepStateAt(index: number): StepState {
    if (index < shownDone) return 'done';
    if (index === shownDone) return 'active';
    return 'upcoming';
  }

  const readingState = stepStateAt(0);
  const brandState = stepStateAt(1);
  const productState = stepStateAt(2);
  const emailsState = stepStateAt(3);

  return (
    // The pane centers this content inside its ~26rem pending box (flex
    // items-center justify-center), so we only need internal rhythm here:
    // generous gap between lines + comfortable padding so nothing hugs the
    // edges. We do NOT touch the pane's container.
    <div className="flex flex-col gap-5 px-6 py-6">
      <FeedLine
        index={0}
        state={readingState}
        inFlightLabel={`Reading ${domain}`}
        doneLabel={`Read ${domain}`}
      />
      <FeedLine
        index={1}
        state={brandState}
        inFlightLabel="Learning your brand"
        doneLabel="Learned your brand"
        artifact={brandProfile ? <BrandArtifact profile={brandProfile} /> : undefined}
      />
      <FeedLine
        index={2}
        state={productState}
        inFlightLabel="Reading your product"
        doneLabel="Read your product"
        artifact={productFacts ? <ProductArtifact facts={productFacts} /> : undefined}
      />
      <FeedLine
        index={3}
        state={emailsState}
        inFlightLabel={`${readyEmails} of 3 ready`}
        doneLabel="3 of 3 ready"
        label={<EmailsCounterLabel ready={readyEmails} />}
      />
    </div>
  );
}
