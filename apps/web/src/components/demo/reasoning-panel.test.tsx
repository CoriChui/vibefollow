import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ReasoningPanel } from './reasoning-panel';

const reasoning =
  'John signed up, opened the welcome, then went quiet for three days. ' +
  'A specific nudge toward his first deal fits an evaluation-mode founder testing the product.';

describe('ReasoningPanel', () => {
  it('renders the "Why the agent sent this" header', () => {
    render(<ReasoningPanel reasoning={reasoning} />);
    expect(screen.getByText(/why the agent sent this/i)).toBeInTheDocument();
  });

  it('renders the reasoning text', () => {
    render(<ReasoningPanel reasoning={reasoning} />);
    expect(screen.getByText(reasoning)).toBeInTheDocument();
  });

  it('exposes an accessible region label', () => {
    render(<ReasoningPanel reasoning={reasoning} />);
    expect(
      screen.getByRole('complementary', { name: /why the agent sent this/i }),
    ).toBeInTheDocument();
  });
});
