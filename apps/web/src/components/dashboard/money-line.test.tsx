import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MoneyLine } from './money-line';

describe('MoneyLine', () => {
  it('healthy: shows sends + conversions', () => {
    render(<MoneyLine sent={199} conversions={12} conversionRate={0.06} pendingDrafts={0} />);
    expect(screen.getByText(/199 sent/i)).toBeInTheDocument();
    expect(screen.getByText(/12 conversions/i)).toBeInTheDocument();
  });
  it('stalled: 0 sent + pending drafts → "ready to start" prompt', () => {
    render(<MoneyLine sent={0} conversions={0} conversionRate={null} pendingDrafts={377} />);
    expect(screen.getByText(/377 emails ready/i)).toBeInTheDocument();
  });
  it('brand-new: 0 sent + 0 drafts → connect prompt', () => {
    render(<MoneyLine sent={0} conversions={0} conversionRate={null} pendingDrafts={0} />);
    expect(screen.getByText(/connect your app/i)).toBeInTheDocument();
  });
});
