import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import type { BillingOverview } from '@/lib/api';

vi.mock('@/lib/api', () => ({
  getBillingOverview: vi.fn(),
  getCustomerPortalUrl: vi.fn(),
  createCheckoutSession: vi.fn(),
}));

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const apiMock = await import('@/lib/api');
const { Billing } = await import('./billing');

function makeOverview(overrides: Partial<BillingOverview['founder']> = {}): BillingOverview {
  return {
    founder: {
      plan: 'startup',
      planExpiresAt: null,
      planAnniversary: '2026-05-19T18:05:39.000Z',
      trialDaysLeft: null,
      activeNurturedUsersLimit: 500,
      projectsLimit: 1,
      activeNurturedUsersTotal: 0,
      usagePercent: 0,
      cancelAtPeriodEnd: false,
      currentPeriodEnd: '2026-06-19T18:05:33.000Z',
      subscriptionStatus: 'active',
      hasStripeCustomer: true,
      ...overrides,
    },
    projects: [
      {
        projectId: 'p-alpha',
        projectName: 'E2E Test Alpha',
        status: 'active',
        yearMonth: '2026-05',
        activeNurturedUsers: 0,
        emailsSent: 0,
      },
    ],
  };
}

function renderBilling() {
  return render(
    <MemoryRouter>
      <Billing />
    </MemoryRouter>,
  );
}

describe('Billing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // jsdom doesn't implement scrollIntoView; stub it so the smooth-scroll
    // button doesn't blow up under test
    Element.prototype.scrollIntoView = vi.fn();
  });
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('shows a loading skeleton initially', () => {
    vi.mocked(apiMock.getBillingOverview).mockReturnValueOnce(new Promise(() => {}));
    renderBilling();
    expect(screen.getByLabelText(/loading billing/i)).toBeInTheDocument();
  });

  it('shows error banner when overview fails to load', async () => {
    vi.mocked(apiMock.getBillingOverview).mockRejectedValueOnce(new Error('boom'));
    renderBilling();
    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('boom');
    });
  });

  describe('active paid plan (startup)', () => {
    it('renders the founder header without a status pill or picker', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(makeOverview());
      renderBilling();
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /startup/i, level: 3 })).toBeInTheDocument();
      });
      // Picker hidden for paid plans
      expect(screen.queryByRole('heading', { name: /pick a tier/i })).not.toBeInTheDocument();
      // No "Past due" / "Trial" / "Canceled" pill
      expect(screen.queryByText(/past due/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/^trial$/i)).not.toBeInTheDocument();
    });

    it('shows "Manage subscription" button that opens portal', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(makeOverview());
      vi.mocked(apiMock.getCustomerPortalUrl).mockResolvedValueOnce({
        url: 'https://billing.stripe.com/p/session/test',
      });
      // jsdom can't navigate; stub window.location
      const locStub = { href: '' } as Location;
      Object.defineProperty(window, 'location', { value: locStub, writable: true });

      renderBilling();
      const btn = await screen.findByRole('button', { name: /manage subscription/i });
      await userEvent.click(btn);

      await waitFor(() => {
        expect(apiMock.getCustomerPortalUrl).toHaveBeenCalledOnce();
        expect(locStub.href).toBe('https://billing.stripe.com/p/session/test');
      });
    });

    it('shows renewal date for active sub', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(makeOverview());
      renderBilling();
      await waitFor(() => {
        expect(screen.getByText(/renews on/i)).toBeInTheDocument();
      });
    });
  });

  describe('trial plan', () => {
    it('renders the tier picker with three plan cards', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({
          plan: 'trial',
          trialDaysLeft: 7,
          planExpiresAt: '2026-05-27T00:00:00.000Z',
          hasStripeCustomer: false,
          currentPeriodEnd: null,
          subscriptionStatus: null,
        }),
      );
      renderBilling();
      await waitFor(() => {
        expect(screen.getByRole('heading', { name: /pick a tier/i })).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /upgrade to startup/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /upgrade to growing/i })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /upgrade to scale/i })).toBeInTheDocument();
      // Trial pill IS shown
      expect(screen.getByText(/^trial$/i)).toBeInTheDocument();
      // Days left
      expect(screen.getByText(/7 days left in trial/i)).toBeInTheDocument();
    });

    it('toggles monthly ↔ annual prices', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ plan: 'trial', trialDaysLeft: 7, hasStripeCustomer: false }),
      );
      renderBilling();
      await screen.findByRole('heading', { name: /pick a tier/i });

      // Monthly default: $49, $199, $449
      expect(screen.getByText('$49')).toBeInTheDocument();
      expect(screen.getByText('$199')).toBeInTheDocument();
      expect(screen.getByText('$449')).toBeInTheDocument();

      // Click annual toggle
      const annualBtn = screen.getByRole('button', { name: /annual.*save 25/i });
      await userEvent.click(annualBtn);

      // Annual: $37, $149, $336
      await waitFor(() => {
        expect(screen.getByText('$37')).toBeInTheDocument();
      });
      expect(screen.getByText('$149')).toBeInTheDocument();
      expect(screen.getByText('$336')).toBeInTheDocument();
    });

    it('Upgrade plan header button scrolls to picker', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ plan: 'trial', trialDaysLeft: 7, hasStripeCustomer: false }),
      );
      renderBilling();
      const btn = await screen.findByRole('button', { name: /upgrade plan/i });
      await userEvent.click(btn);
      expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith(
        expect.objectContaining({ behavior: 'smooth' }),
      );
    });

    it('clicking a tier opens Checkout with the selected plan + interval', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ plan: 'trial', trialDaysLeft: 7, hasStripeCustomer: false }),
      );
      vi.mocked(apiMock.createCheckoutSession).mockResolvedValueOnce({
        url: 'https://checkout.stripe.com/c/pay/cs_test_xx',
      });
      const locStub = { href: '' } as Location;
      Object.defineProperty(window, 'location', { value: locStub, writable: true });

      renderBilling();
      // Switch to annual first
      await userEvent.click(await screen.findByRole('button', { name: /annual.*save 25/i }));

      await userEvent.click(screen.getByRole('button', { name: /upgrade to growing/i }));

      await waitFor(() => {
        expect(apiMock.createCheckoutSession).toHaveBeenCalledWith({
          plan: 'growing',
          interval: 'annual',
        });
        expect(locStub.href).toBe('https://checkout.stripe.com/c/pay/cs_test_xx');
      });
    });
  });

  describe('past_due state', () => {
    it('renders the payment-failed banner with update button', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ subscriptionStatus: 'past_due' }),
      );
      renderBilling();
      await waitFor(() => {
        expect(screen.getByText(/payment failed/i)).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /update payment method/i })).toBeInTheDocument();
      // 'Past due' pill in the founder header
      expect(screen.getByText(/past due/i)).toBeInTheDocument();
    });
  });

  describe('canceled state', () => {
    it('shows Canceled pill', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ subscriptionStatus: 'canceled' }),
      );
      renderBilling();
      await waitFor(() => {
        expect(screen.getByText(/canceled/i)).toBeInTheDocument();
      });
    });
  });

  describe('scheduled-cancel state', () => {
    it('shows "Cancellation scheduled" pill', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(
        makeOverview({ cancelAtPeriodEnd: true }),
      );
      renderBilling();
      await waitFor(() => {
        expect(screen.getByText(/cancellation scheduled/i)).toBeInTheDocument();
      });
    });
  });

  describe('per-project usage table', () => {
    it('renders rows for each project', async () => {
      vi.mocked(apiMock.getBillingOverview).mockResolvedValueOnce(makeOverview());
      renderBilling();
      await waitFor(() => {
        expect(screen.getByText('E2E Test Alpha')).toBeInTheDocument();
      });
    });
  });
});
