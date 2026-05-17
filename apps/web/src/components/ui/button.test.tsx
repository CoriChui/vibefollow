import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { Button } from './button';

describe('Button', () => {
  it('renders with default size', () => {
    render(<Button>Default</Button>);
    const btn = screen.getByRole('button', { name: 'Default' });
    expect(btn.className).toMatch(/px-4/);
    expect(btn.className).toMatch(/py-2/);
  });

  it('renders with size="sm" (desktop-only)', () => {
    render(<Button size="sm">Small</Button>);
    const btn = screen.getByRole('button', { name: 'Small' });
    expect(btn.className).toMatch(/px-3/);
    expect(btn.className).toMatch(/text-xs/);
  });

  it('renders with size="touch" giving a 44px height (h-11)', () => {
    render(<Button size="touch">Touch</Button>);
    const btn = screen.getByRole('button', { name: 'Touch' });
    expect(btn.className).toMatch(/h-11/);
    expect(btn.className).toMatch(/px-4/);
  });

  it('respects the variant prop alongside size="touch"', () => {
    render(
      <Button size="touch" variant="primary">
        Send
      </Button>,
    );
    const btn = screen.getByRole('button', { name: 'Send' });
    expect(btn.className).toMatch(/h-11/);
    expect(btn.className).toMatch(/bg-charcoal/);
  });
});
