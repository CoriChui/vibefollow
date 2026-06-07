import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { BuildFeed } from './build-feed';
import type { BrandProfile } from '@/lib/brand-profile-client';
import type { ProductFacts } from '@/lib/onboarding-client';
import type { StarterEmail } from '@/lib/starter-emails-client';

// The in-flight emails counter renders the live count in its own span (so it
// can micro-animate on increment), which splits "n of 3 ready" across
// elements. This matcher checks the normalized text content of an element that
// owns the full phrase, regardless of internal wrapping.
const hasNormalizedText = (text: string) => (_content: string, node: Element | null) => {
  if (!node) return false;
  const normalized = node.textContent?.replace(/\s+/g, ' ').trim() ?? '';
  if (normalized !== text) return false;
  // Match the innermost element that contains the full phrase (avoid matching
  // every ancestor up the tree).
  const childIsMatch = Array.from(node.children).some(
    (child) => child.textContent?.replace(/\s+/g, ' ').trim() === text,
  );
  return !childIsMatch;
};

// ── fixtures ──────────────────────────────────────────────────────────────────

const palette = {
  primary: '#1a1a2e',
  secondary: '#16213e',
  accent: '#0f3460',
  neutral: '#e94560',
};

const brandProfile: BrandProfile = {
  id: 'bp-1',
  projectId: 'proj-1',
  capturedVersion: 1,
  palette,
  typography: {},
  voiceTokens: { tone: ['friendly', 'direct', 'warm'], voiceSamples: [] },
  vibe: 'minimal',
  imageHints: {},
  capturedFromUrl: 'https://acme.io',
  capturedAt: null,
  triggeredBy: 'auto',
  createdAt: '2026-01-01T00:00:00Z',
  updatedAt: '2026-01-01T00:00:00Z',
};

const productFacts: ProductFacts = {
  product_name: 'Acme SaaS',
  value_prop: 'The best SaaS ever',
  tariffs: [
    { name: 'Starter', summary: 'Basic plan' },
    { name: 'Pro', summary: 'Pro plan' },
  ],
  features: [
    { name: 'Feature A', summary: 'Does A' },
    { name: 'Feature B', summary: 'Does B' },
    { name: 'Feature C', summary: 'Does C' },
    { name: 'Feature D', summary: 'Does D' },
    { name: 'Feature E', summary: 'Does E' },
    { name: 'Feature F', summary: 'Does F' },
    { name: 'Feature G', summary: 'Does G' },
    { name: 'Feature H', summary: 'Does H' },
  ],
};

const readyEmail = (moment: string): StarterEmail => ({
  id: moment,
  moment: moment as StarterEmail['moment'],
  status: 'ready',
  subjectSamples: ['Subject'],
  html: '<p>hi</p>',
  text: 'hi',
  isFallback: false,
});

const pendingEmail = (moment: string): StarterEmail => ({
  id: moment,
  moment: moment as StarterEmail['moment'],
  status: 'pending',
  subjectSamples: [],
  html: '',
  text: '',
  isFallback: false,
});

// ── all in-flight ─────────────────────────────────────────────────────────────

describe('BuildFeed — all in-flight (nothing ready)', () => {
  it('shows all four lines in in-flight state', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[pendingEmail('welcome')]}
      />,
    );
    expect(screen.getByText(/reading acme\.io/i)).toBeInTheDocument();
    expect(screen.getByText(/learning your brand/i)).toBeInTheDocument();
    expect(screen.getByText(/reading your product/i)).toBeInTheDocument();
    expect(screen.getByText(hasNormalizedText('0 of 3 ready'))).toBeInTheDocument();
  });

  it('strips https:// scheme from homepageUrl', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io/page/"
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    // Should show domain without scheme or trailing slash
    expect(screen.getByText(/reading acme\.io\/page/i)).toBeInTheDocument();
  });

  it('falls back to "your site" when homepageUrl is null', () => {
    render(
      <BuildFeed
        homepageUrl={null}
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/reading your site/i)).toBeInTheDocument();
  });
});

// ── brand profile arrives ─────────────────────────────────────────────────────

describe('BuildFeed — brand profile present', () => {
  it('shows "Learned your brand" when brandProfile is present', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={brandProfile}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/learned your brand/i)).toBeInTheDocument();
  });

  it('renders 4 palette swatches with actual hex as background-color', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={brandProfile}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    const swatch = screen.getByLabelText('#1a1a2e');
    expect(swatch).toHaveStyle({ backgroundColor: '#1a1a2e' });
    expect(screen.getByLabelText('#16213e')).toHaveStyle({ backgroundColor: '#16213e' });
    expect(screen.getByLabelText('#0f3460')).toHaveStyle({ backgroundColor: '#0f3460' });
    expect(screen.getByLabelText('#e94560')).toHaveStyle({ backgroundColor: '#e94560' });
  });

  it('renders up to 3 tone words joined with " · "', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={brandProfile}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText('friendly · direct · warm')).toBeInTheDocument();
  });

  it('caps tone words at 3 even when more are in the array', () => {
    const manyTones: BrandProfile = {
      ...brandProfile,
      voiceTokens: { tone: ['a', 'b', 'c', 'd', 'e'], voiceSamples: [] },
    };
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={manyTones}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText('a · b · c')).toBeInTheDocument();
    // 'd' and 'e' should not appear in the tone words output
    expect(screen.queryByText('a · b · c · d')).not.toBeInTheDocument();
  });
});

// ── product facts arrive ──────────────────────────────────────────────────────

describe('BuildFeed — product facts present', () => {
  // NOTE: the product line (3rd) only DISPLAYS as done once the lines before
  // it are data-done too (monotone gating). These content tests therefore
  // supply a ready import + brand profile so the product line is reachable.
  it('shows "Read your product" when productFacts is present', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={brandProfile}
        productFacts={productFacts}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/read your product/i)).toBeInTheDocument();
  });

  it('renders product_name and pluralized feature/plan counts', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={brandProfile}
        productFacts={productFacts}
        starterEmails={[]}
      />,
    );
    // 8 features, 2 plans (plural)
    expect(screen.getByText(/Acme SaaS · 8 features · 2 plans/)).toBeInTheDocument();
  });

  it('uses singular "feature" and "plan" for counts of 1', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={brandProfile}
        productFacts={{
          ...productFacts,
          features: [productFacts.features[0]],
          tariffs: [productFacts.tariffs[0]],
        }}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/1 feature · 1 plan/)).toBeInTheDocument();
  });

  it('marks reading line done when productFacts is present (even if importStatus is running)', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={null}
        productFacts={productFacts}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/read acme\.io/i)).toBeInTheDocument();
    expect(screen.queryByText(/reading acme\.io/i)).not.toBeInTheDocument();
  });
});

// ── reading line done states ──────────────────────────────────────────────────

describe('BuildFeed — reading line', () => {
  it('marks reading done when importStatus is "ready"', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/read acme\.io/i)).toBeInTheDocument();
  });

  it('stays in-flight when importStatus is "queued" and no facts', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="queued"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    expect(screen.getByText(/reading acme\.io/i)).toBeInTheDocument();
  });
});

// ── emails count ──────────────────────────────────────────────────────────────

describe('BuildFeed — emails line', () => {
  it('shows "1 of 3 ready" when one starter email is ready', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[
          readyEmail('welcome'),
          pendingEmail('onboarding_stall'),
          pendingEmail('trial_expiring'),
        ]}
      />,
    );
    expect(screen.getByText(hasNormalizedText('1 of 3 ready'))).toBeInTheDocument();
  });

  it('shows "3 of 3 ready" and marks done when all 3 ready', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={null}
        productFacts={null}
        starterEmails={[
          readyEmail('welcome'),
          readyEmail('onboarding_stall'),
          readyEmail('trial_expiring'),
        ]}
      />,
    );
    expect(screen.getByText(hasNormalizedText('3 of 3 ready'))).toBeInTheDocument();
  });
});

// ── stepper state logic ───────────────────────────────────────────────────────

describe('BuildFeed — stepper: active indicator and upcoming dimming', () => {
  it('shows the active indicator on the first incomplete line when nothing is done', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    // Only one active indicator should exist (the first incomplete line)
    expect(screen.getAllByTestId('active-indicator')).toHaveLength(1);
  });

  it('moves the active indicator to the brand line once reading is done', () => {
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    // Reading is done, brand is now active — still exactly one indicator
    expect(screen.getAllByTestId('active-indicator')).toHaveLength(1);
    // Brand is in active (present-tense) state
    expect(screen.getByText(/learning your brand/i)).toBeInTheDocument();
  });
});

// ── monotone gating: later-line data cannot jump ahead ─────────────────────────

describe('BuildFeed — monotone gating', () => {
  it('does NOT display the brand line as done while the reading line is still in-flight', () => {
    // Brand profile has landed but reading has not (importStatus queued, no
    // facts). The honest reading-done rule treats a present brand profile as
    // proof the site was read, so reading IS data-done here — to test the gate
    // in isolation we need a later line done while an *earlier* one is not.
    // Use product facts present but brand absent: product (line 3) is data-done
    // yet brand (line 2) is not, so product must not display as done.
    render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="ready"
        brandProfile={null}
        productFacts={productFacts}
        starterEmails={[]}
      />,
    );
    // Reading is done (importStatus ready). Brand is NOT done → it is the
    // active line, present-tense.
    expect(screen.getByText(/learning your brand/i)).toBeInTheDocument();
    // Product (later line) has data but the gate holds it back: it must show
    // the present-tense in-flight label, NOT "Read your product", and its
    // artifact must not yet render.
    expect(screen.getByText(/reading your product/i)).toBeInTheDocument();
    expect(screen.queryByText(/read your product/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Acme SaaS · 8 features · 2 plans/)).not.toBeInTheDocument();
  });
});

// ── cascade reveal: lines unlocking together stagger ~400 ms apart ─────────────

describe('BuildFeed — cascade reveal', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('reveals two lines that unlock on the same tick one-then-the-other across ~400 ms', () => {
    vi.useFakeTimers();

    // Mount empty (the real flow: feed appears before any data lands).
    const { rerender } = render(
      <BuildFeed
        homepageUrl="https://acme.io"
        importStatus="running"
        brandProfile={null}
        productFacts={null}
        starterEmails={[]}
      />,
    );
    // Nothing done yet: reading line is active, present-tense.
    expect(screen.getByText(/reading acme\.io/i)).toBeInTheDocument();
    expect(screen.queryByText(/^read acme\.io/i)).not.toBeInTheDocument();

    // One poll tick lands BOTH reading (status ready) and brand at once.
    act(() => {
      rerender(
        <BuildFeed
          homepageUrl="https://acme.io"
          importStatus="ready"
          brandProfile={brandProfile}
          productFacts={null}
          starterEmails={[]}
        />,
      );
    });

    // Immediately after the tick: still nothing flipped (cascade hasn't run).
    expect(screen.queryByText(/^read acme\.io/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/learned your brand/i)).not.toBeInTheDocument();

    // After ~400 ms: only the FIRST line reveals.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText(/read acme\.io/i)).toBeInTheDocument();
    expect(screen.queryByText(/learned your brand/i)).not.toBeInTheDocument();

    // After another ~400 ms: the SECOND line reveals.
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(screen.getByText(/learned your brand/i)).toBeInTheDocument();
  });
});
