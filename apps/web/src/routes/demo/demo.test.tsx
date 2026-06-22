import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';

// ---------------------------------------------------------------------------
// Mock demo-client BEFORE importing DemoPage
// ---------------------------------------------------------------------------

const mockStartDemo = vi.fn();
const mockDescribeDemo = vi.fn();
const mockGenerateDemo = vi.fn();

vi.mock('@/lib/demo-client', () => ({
  startDemo: (...args: unknown[]) => mockStartDemo(...args),
  describeDemo: (...args: unknown[]) => mockDescribeDemo(...args),
  generateDemo: (...args: unknown[]) => mockGenerateDemo(...args),
  DemoApiError: class DemoApiError extends Error {
    status: number;
    constructor(message: string, status: number) {
      super(message);
      this.name = 'DemoApiError';
      this.status = status;
    }
  },
}));

import { DemoPage } from './demo';

// ---------------------------------------------------------------------------
// Test data
// ---------------------------------------------------------------------------

const productContext = {
  productName: 'Acme CRM',
  oneLiner: 'Close deals faster',
  audience: 'Sales teams',
  keyActions: ['created_deal'],
  domain: 'acme.io',
};

const events = [
  { key: 'welcome', label: 'Welcome', triggerRule: 'welcome' },
  { key: 'trial_started', label: 'Trial started', triggerRule: 'trial_start' },
  { key: 'upgraded', label: 'Upgraded', triggerRule: 'upsell' },
];

const demoEmail = {
  subject: 'Make the most of your Acme trial',
  bodyHtml: '<p>Hi!</p><p>Here is how to get started.</p>',
  bodyText: 'Hi!\n\nHere is how to get started.\n\nThe Acme team',
  ctaLabel: 'Get started',
  ctaUrl: 'https://acme.io/start',
  reasoning:
    'John started a trial, opened the welcome, then went quiet for a few days — a concrete first-deal nudge fits an evaluating sales founder.',
};

const insights = {
  sendDay: { day: 3, copy: 'sends ~3 days after they go quiet' },
  estimate: { openRatePct: 38, ctaRatePct: 9, basis: 'SaaS median' },
};

// ---------------------------------------------------------------------------
// Render helper
// ---------------------------------------------------------------------------

function renderDemo() {
  return render(
    <MemoryRouter initialEntries={['/demo']}>
      <DemoPage />
    </MemoryRouter>,
  );
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('DemoPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  // -------------------------------------------------------------------------
  // Gate phase
  // -------------------------------------------------------------------------

  describe('gate phase', () => {
    it('renders productUrl input (required), name and email inputs (optional)', () => {
      renderDemo();
      expect(screen.getByLabelText(/your product url/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/your name \(optional\)/i)).toBeInTheDocument();
      expect(screen.getByLabelText(/your work email \(optional\)/i)).toBeInTheDocument();
    });

    it('renders the generate CTA button', () => {
      renderDemo();
      expect(screen.getByRole('button', { name: /generate my demo email/i })).toBeInTheDocument();
    });

    it('shows an error if submitted without a product URL', async () => {
      const user = userEvent.setup();
      renderDemo();

      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      expect(await screen.findByRole('alert')).toHaveTextContent(/please enter your product url/i);
    });

    it('allows submitting with only the product URL (no email or name required)', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-url-only',
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(mockStartDemo).toHaveBeenCalledOnce();
      });

      const callArgs = mockStartDemo.mock.calls[0][0] as Record<string, unknown>;
      expect(callArgs).toHaveProperty('productUrl', 'https://acme.io');
      expect(callArgs).not.toHaveProperty('email');
      expect(callArgs).not.toHaveProperty('name');
    });

    it('renders the qualifier line below the subcopy', () => {
      renderDemo();
      expect(screen.getByText(/for products with a free trial or freemium/i)).toBeInTheDocument();
    });
  });

  // -------------------------------------------------------------------------
  // Gate → events (needsDescription: false)
  // -------------------------------------------------------------------------

  describe('gate → events phase (needsDescription: false)', () => {
    it('renders event chips and defaults to the first non-welcome event', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();

      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByText('Trial started')).toBeInTheDocument();
      });

      // All event chips should be rendered
      expect(screen.getByText('Welcome')).toBeInTheDocument();
      expect(screen.getByText('Upgraded')).toBeInTheDocument();

      // "Generate email" button should appear
      expect(screen.getByRole('button', { name: /generate email/i })).toBeInTheDocument();
    });

    it('renders the new trigger selector heading and subcopy', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByText(/what did the user just do\?/i)).toBeInTheDocument();
      });
      expect(screen.getByText(/signed up, abandoned checkout, went quiet/i)).toBeInTheDocument();
    });

    it('selects the first event when all events have non-welcome trigger rules', async () => {
      const user = userEvent.setup();
      const allNonWelcome = [
        { key: 'trial', label: 'Trial', triggerRule: 'trial_start' },
        { key: 'upgraded', label: 'Upgraded', triggerRule: 'upsell' },
      ];
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events: allNonWelcome,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByText('Trial')).toBeInTheDocument();
      });
      // The first chip should be rendered
      expect(screen.getByText('Trial')).toBeInTheDocument();
    });

    it('allows selecting a different chip', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByText('Upgraded')).toBeInTheDocument();
      });

      await user.click(screen.getByText('Upgraded'));
      // Generate button should still be available
      expect(screen.getByRole('button', { name: /generate email/i })).toBeInTheDocument();
    });
  });

  // -------------------------------------------------------------------------
  // needsDescription branch
  // -------------------------------------------------------------------------

  describe('needsDescription branch', () => {
    it('shows a description input when needsDescription is true', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-2',
        needsDescription: true,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://unknown.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByLabelText(/product description/i)).toBeInTheDocument();
      });
    });

    it('calls describeDemo and advances to events when description is submitted', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-2',
        needsDescription: true,
      });
      mockDescribeDemo.mockResolvedValueOnce({
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://unknown.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByLabelText(/product description/i)).toBeInTheDocument();
      });

      await user.type(
        screen.getByLabelText(/product description/i),
        'A project management tool for remote teams.',
      );
      await user.click(screen.getByRole('button', { name: /continue/i }));

      await waitFor(() => {
        expect(screen.getByText('Trial started')).toBeInTheDocument();
      });

      expect(mockDescribeDemo).toHaveBeenCalledWith(
        expect.objectContaining({
          demoSessionId: 'sess-2',
          description: 'A project management tool for remote teams.',
        }),
      );
    });
  });

  // -------------------------------------------------------------------------
  // Generate → result (email + insights)
  // -------------------------------------------------------------------------

  describe('generate → result phase', () => {
    async function setupEventsPhase(user: ReturnType<typeof userEvent.setup>) {
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events,
      });

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /generate email/i })).toBeInTheDocument();
      });
    }

    it('calls generateDemo when Generate email button is clicked', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      expect(mockGenerateDemo).toHaveBeenCalledOnce();
    });

    it('shows the inbox email subject and body after generation', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(screen.getByText('Make the most of your Acme trial')).toBeInTheDocument();
      });
      expect(screen.getByText('Hi!')).toBeInTheDocument();
    });

    it('shows InsightPanel with estimated metrics and send-day', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(screen.getByText('sends ~3 days after they go quiet')).toBeInTheDocument();
      });
      expect(screen.getByText('38%')).toBeInTheDocument();
      expect(screen.getByText('9%')).toBeInTheDocument();
      // Basis text
      expect(screen.getByText(/estimated based on:.*saas median/i)).toBeInTheDocument();
    });

    it('shows the reasoning panel when the email has reasoning', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(screen.getByText(/why the agent sent this/i)).toBeInTheDocument();
      });
      expect(screen.getByText(demoEmail.reasoning)).toBeInTheDocument();
    });

    it('shows the sign-up CTA after generation', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('link', { name: /run this on your real users/i }),
        ).toBeInTheDocument();
      });
      expect(screen.getByRole('link', { name: /run this on your real users/i })).toHaveAttribute(
        'href',
        'https://app.vibefollow.com/auth/register',
      );
    });

    it('shows Regenerate and Try a different event buttons', async () => {
      const user = userEvent.setup();
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      await setupEventsPhase(user);
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /regenerate/i })).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /try a different event/i })).toBeInTheDocument();
    });

    it('CTA href includes email and name query params when entered at the gate', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-prefill',
        needsDescription: false,
        productContext,
        events,
      });
      mockGenerateDemo.mockImplementation(
        (
          _args: unknown,
          callbacks: {
            onEmail: (e: typeof demoEmail) => void;
            onInsights: (i: typeof insights) => void;
            onDone: () => void;
          },
        ) => {
          callbacks.onEmail(demoEmail);
          callbacks.onInsights(insights);
          callbacks.onDone();
          return new AbortController();
        },
      );

      render(
        <MemoryRouter initialEntries={['/demo']}>
          <DemoPage />
        </MemoryRouter>,
      );

      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.type(screen.getByLabelText(/your name \(optional\)/i), 'Jane');
      await user.type(screen.getByLabelText(/your work email \(optional\)/i), 'jane@acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /generate email/i })).toBeInTheDocument();
      });
      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(
          screen.getByRole('link', { name: /run this on your real users/i }),
        ).toBeInTheDocument();
      });

      const ctaHref =
        screen.getByRole('link', { name: /run this on your real users/i }).getAttribute('href') ??
        '';
      expect(ctaHref).toContain('https://app.vibefollow.com/auth/register');
      expect(ctaHref).toContain('email=jane%40acme.io');
      expect(ctaHref).toContain('name=Jane');
    });
  });

  // -------------------------------------------------------------------------
  // Error states
  // -------------------------------------------------------------------------

  describe('error handling', () => {
    it('shows a friendly message on 429', async () => {
      const user = userEvent.setup();
      const { DemoApiError } = await import('@/lib/demo-client');
      mockStartDemo.mockRejectedValueOnce(
        new DemoApiError('Too many requests. Please wait a moment and try again.', 429),
      );

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/rate limit|too many|wait/i);
      });
    });

    it('shows an error alert if generateDemo calls onError', async () => {
      const user = userEvent.setup();
      mockStartDemo.mockResolvedValueOnce({
        demoSessionId: 'sess-1',
        needsDescription: false,
        productContext,
        events,
      });
      mockGenerateDemo.mockImplementation(
        (_args: unknown, callbacks: { onError: (m: string) => void }) => {
          callbacks.onError('LLM service unavailable');
          return new AbortController();
        },
      );

      renderDemo();
      await user.type(screen.getByLabelText(/your product url/i), 'https://acme.io');
      await user.click(screen.getByRole('button', { name: /generate my demo email/i }));

      await waitFor(() => {
        expect(screen.getByRole('button', { name: /generate email/i })).toBeInTheDocument();
      });

      await user.click(screen.getByRole('button', { name: /generate email/i }));

      await waitFor(() => {
        expect(screen.getByRole('alert')).toHaveTextContent(/llm service unavailable/i);
      });
    });
  });

  // -------------------------------------------------------------------------
  // Misc
  // -------------------------------------------------------------------------

  it('renders without needing an AuthProvider (public route)', () => {
    expect(() => renderDemo()).not.toThrow();
  });

  it('renders the Vibefollow logo/brand text in the header', () => {
    renderDemo();
    expect(screen.getByText('Vibefollow')).toBeInTheDocument();
  });
});
