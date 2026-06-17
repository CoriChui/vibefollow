import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { InsightPanel } from './insight-panel';
import type { DemoInsights } from '@/lib/demo-client';

const insights: DemoInsights = {
  sendDay: { day: 'Tuesday', copy: 'Mid-week emails see the highest engagement for SaaS tools.' },
  estimate: { openRatePct: 42, ctaRatePct: 12, basis: 'SaaS industry median (2024)' },
};

describe('InsightPanel', () => {
  it('renders the send day name', () => {
    render(<InsightPanel insights={insights} />);
    expect(screen.getByText('Tuesday')).toBeInTheDocument();
  });

  it('renders the send-day copy text', () => {
    render(<InsightPanel insights={insights} />);
    expect(screen.getByText(/mid-week emails see the highest engagement/i)).toBeInTheDocument();
  });

  it('renders the estimated open rate percentage', () => {
    render(<InsightPanel insights={insights} />);
    expect(screen.getByText('42%')).toBeInTheDocument();
  });

  it('renders the estimated CTA rate percentage', () => {
    render(<InsightPanel insights={insights} />);
    expect(screen.getByText('12%')).toBeInTheDocument();
  });

  it('labels both metrics explicitly as "estimated"', () => {
    render(<InsightPanel insights={insights} />);
    // Both stat labels must contain "estimated" so visitors are not misled
    const labels = screen.getAllByText(/estimated/i);
    expect(labels.length).toBeGreaterThanOrEqual(2);
  });

  it('renders the basis text with an "Estimated based on:" prefix', () => {
    render(<InsightPanel insights={insights} />);
    expect(screen.getByText(/estimated based on:.*saas industry median/i)).toBeInTheDocument();
  });

  it('has accessible labels for the stat values', () => {
    render(<InsightPanel insights={insights} />);
    expect(
      screen.getByRole('paragraph', { name: /estimated open rate: 42 percent/i }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('paragraph', { name: /estimated cta click rate: 12 percent/i }),
    ).toBeInTheDocument();
  });
});
