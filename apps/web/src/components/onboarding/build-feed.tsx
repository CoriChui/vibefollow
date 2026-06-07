/**
 * BuildFeed — live build checklist shown while the reveal pane is pending.
 *
 * Pure presentational: all polling lives in reveal-step. Each of the four
 * lines ticks independently as its data arrives.
 */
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

function FeedLine({
  done,
  inFlightLabel,
  doneLabel,
  artifact,
}: {
  done: boolean;
  inFlightLabel: string;
  doneLabel: string;
  artifact?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        {done ? (
          <span className="text-teal-deep font-mono text-sm">✓</span>
        ) : (
          <span className="w-2 h-2 rounded-full bg-rust animate-pulse inline-block" />
        )}
        <span className="font-mono text-[11px] uppercase tracking-wide text-charcoal-soft">
          {done ? doneLabel : inFlightLabel}
        </span>
      </div>
      {done && artifact && <div className="pl-4">{artifact}</div>}
    </div>
  );
}

function PaletteSwatches({ palette }: { palette: BrandProfile['palette'] }) {
  const swatches = [palette.primary, palette.secondary, palette.accent, palette.neutral];
  return (
    <div className="flex gap-1 items-center">
      {swatches.map((hex) => (
        <span
          key={hex}
          className="inline-block w-4 h-4 rounded-chip border border-line"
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
  return <span className="font-mono text-[11px] text-charcoal-soft">{words}</span>;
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
    <span className="font-mono text-[11px] text-charcoal-soft">
      {facts.product_name} · {featureCount} · {planCount}
    </span>
  );
}

// ── main component ────────────────────────────────────────────────────────────

export function BuildFeed({
  homepageUrl,
  importStatus,
  brandProfile,
  productFacts,
  starterEmails,
}: BuildFeedProps) {
  const domain = stripScheme(homepageUrl);

  const readingDone = importStatus === 'ready' || productFacts != null;
  const brandDone = brandProfile != null;
  const productDone = productFacts != null;

  const readyEmails = starterEmails.filter((e) => e.status === 'ready').length;
  const emailsDone = readyEmails >= 3;

  return (
    <div className="flex flex-col gap-3 px-2 py-1">
      <FeedLine
        done={readingDone}
        inFlightLabel={`Reading ${domain}`}
        doneLabel={`Read ${domain}`}
      />
      <FeedLine
        done={brandDone}
        inFlightLabel="Learning your brand"
        doneLabel="Learned your brand"
        artifact={brandProfile ? <BrandArtifact profile={brandProfile} /> : undefined}
      />
      <FeedLine
        done={productDone}
        inFlightLabel="Reading your product"
        doneLabel="Read your product"
        artifact={productFacts ? <ProductArtifact facts={productFacts} /> : undefined}
      />
      <FeedLine
        done={emailsDone}
        inFlightLabel={`${readyEmails} of 3 ready`}
        doneLabel="3 of 3 ready"
      />
    </div>
  );
}
