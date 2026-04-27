import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './app';
import { parseWebEnv } from './lib/env';
import { ZodError } from 'zod';

describe('App', () => {
  it('renders placeholder text', () => {
    render(<App />);
    expect(screen.getByText(/AI Revenue Manager/)).toBeInTheDocument();
  });
});

// Test harness that mirrors main.tsx env-validation logic
function EnvGuard({ env }: { env: Record<string, unknown> }) {
  let parsed;
  try {
    parsed = parseWebEnv(env as unknown as ImportMetaEnv);
  } catch (err) {
    const issues =
      err instanceof ZodError ? err.errors.map((e) => e.message).join(', ') : String(err);
    return <div data-testid="env-error">{issues}</div>;
  }
  return <div data-testid="app-loaded">{parsed.VITE_API_URL}</div>;
}

describe('EnvGuard (mirrors main.tsx validation logic)', () => {
  it('renders app content when VITE_API_URL is valid', () => {
    render(<EnvGuard env={{ VITE_API_URL: 'http://localhost:4730/api' }} />);
    expect(screen.getByTestId('app-loaded')).toBeInTheDocument();
    expect(screen.queryByTestId('env-error')).not.toBeInTheDocument();
  });

  it('renders error overlay when VITE_API_URL is missing', () => {
    render(<EnvGuard env={{}} />);
    expect(screen.getByTestId('env-error')).toBeInTheDocument();
    expect(screen.queryByTestId('app-loaded')).not.toBeInTheDocument();
  });
});
