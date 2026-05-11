import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { App } from './app';
import { parseWebEnv } from './lib/env';
import { ZodError } from 'zod';

vi.mock('./lib/auth-client', () => ({
  me: vi.fn().mockRejectedValue(new Error('unauthorized')),
  login: vi.fn(),
  register: vi.fn(),
  logout: vi.fn(),
  loginWithGoogle: vi.fn(),
}));

describe('App', () => {
  it('does not render the marketing landing — the home route is a pure redirect', () => {
    render(<App />);
    // The marketing copy used to live at `/` for guests. After the redesign,
    // `/` redirects to /auth/login (guest) or /projects (authed). Either way,
    // the old marketing text MUST NOT be in the DOM.
    expect(screen.queryByText(/Autonomous lifecycle emails/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Get started/i })).not.toBeInTheDocument();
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
