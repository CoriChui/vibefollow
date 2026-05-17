import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// NOTE: userEvent.setup() installs its own navigator.clipboard.writeText spy
// and restores the default in cleanup — which wipes the mock we register
// at module scope. Any test that needs the writeText spy to register a
// call MUST drive the click via fireEvent (not userEvent). The picker
// test below is the only one that still needs userEvent because Radix's
// pointer-event model requires its async handling.

// ── Mocks ─────────────────────────────────────────────────────────────────────

vi.mock('@/lib/env', () => ({
  parseWebEnv: () => ({ VITE_API_URL: 'http://localhost:4730/api' }),
}));

const writeText = vi.fn().mockResolvedValue(undefined);
Object.defineProperty(globalThis, 'navigator', {
  value: { clipboard: { writeText } },
  writable: true,
  configurable: true,
});

// ── Imports (after mocks) ─────────────────────────────────────────────────────

const { SdkQuickstartPanel } = await import('../sdk-quickstart-panel');
type ApiKeyListItem = import('@/lib/api-keys-client').ApiKeyListItem;

// ── Fixtures ──────────────────────────────────────────────────────────────────

function makeKey(overrides: Partial<ApiKeyListItem> = {}): ApiKeyListItem {
  return {
    id: 'key-1',
    name: 'Default',
    last4: 'abcd',
    keyType: 'ingest',
    scopes: [],
    status: 'active',
    lastUsedAt: null,
    createdAt: new Date('2026-05-17T00:00:00Z').toISOString(),
    revokedAt: null,
    ...overrides,
  };
}

// ── Tests ─────────────────────────────────────────────────────────────────────

describe('SdkQuickstartPanel', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders loading skeletons when loading=true', () => {
    const { container } = render(<SdkQuickstartPanel keys={[]} loading={true} />);
    // Skeleton primitive renders a div with role-less placeholder; assert the
    // section heading is present and that the active-key picker is NOT rendered
    // (which would mean we slipped past the loading branch).
    expect(screen.getByText('Wire up the SDK')).toBeInTheDocument();
    expect(screen.queryByLabelText('Select API key for snippet')).not.toBeInTheDocument();
    // At least one Skeleton element should be present
    expect(container.querySelectorAll('[class*="animate-pulse"]').length).toBeGreaterThan(0);
  });

  it('renders empty state when there are no active keys', () => {
    render(<SdkQuickstartPanel keys={[]} loading={false} />);
    expect(screen.getByText(/Create a key first to see your install snippet/i)).toBeInTheDocument();
    expect(screen.queryByLabelText('Select API key for snippet')).not.toBeInTheDocument();
  });

  it('hides the key picker if the only key is revoked', () => {
    render(
      <SdkQuickstartPanel
        keys={[makeKey({ status: 'revoked', revokedAt: new Date().toISOString() })]}
        loading={false}
      />,
    );
    expect(screen.getByText(/Create a key first to see your install snippet/i)).toBeInTheDocument();
  });

  it('renders npm install command by default', () => {
    render(<SdkQuickstartPanel keys={[makeKey()]} loading={false} />);
    const installBlock = screen.getByLabelText('Install command');
    expect(installBlock.textContent).toContain('npm install @vibefollow/sdk');
  });

  it('switches install command to pnpm when the pnpm tab is clicked', () => {
    render(<SdkQuickstartPanel keys={[makeKey()]} loading={false} />);

    fireEvent.click(screen.getByLabelText('Show pnpm install command'));

    const installBlock = screen.getByLabelText('Install command');
    expect(installBlock.textContent).toContain('pnpm add @vibefollow/sdk');
  });

  it('switches install command to yarn when the yarn tab is clicked', () => {
    render(<SdkQuickstartPanel keys={[makeKey()]} loading={false} />);

    fireEvent.click(screen.getByLabelText('Show yarn install command'));

    const installBlock = screen.getByLabelText('Install command');
    expect(installBlock.textContent).toContain('yarn add @vibefollow/sdk');
  });

  it('renders the init snippet with the last4 of the first active key as a comment hint', () => {
    render(
      <SdkQuickstartPanel
        keys={[makeKey({ name: 'Production', last4: 'a1c4' })]}
        loading={false}
      />,
    );

    const snippet = screen.getByLabelText('SDK init snippet');
    expect(snippet.textContent).toContain("import { VibeFollow } from '@vibefollow/sdk';");
    expect(snippet.textContent).toContain('process.env.VIBEFOLLOW_API_KEY!');
    expect(snippet.textContent).toContain('sk_live_…a1c4');
    expect(snippet.textContent).toContain("vf.users.identify('usr_42'");
    expect(snippet.textContent).toContain("vf.users.signedUp('usr_42'");
  });

  it('Copy button writes the install command to the clipboard', async () => {
    render(<SdkQuickstartPanel keys={[makeKey()]} loading={false} />);

    fireEvent.click(screen.getByLabelText('Copy Install command'));

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('npm install @vibefollow/sdk');
    });
  });

  it('Copy button writes the init snippet to the clipboard', async () => {
    render(<SdkQuickstartPanel keys={[makeKey({ last4: 'abcd' })]} loading={false} />);

    fireEvent.click(screen.getByLabelText('Copy SDK init snippet'));

    await waitFor(() => {
      const lastCall = writeText.mock.calls.at(-1) ?? [];
      const text = String(lastCall[0] ?? '');
      expect(text).toContain("import { VibeFollow } from '@vibefollow/sdk';");
      expect(text).toContain('sk_live_…abcd');
    });
  });

  it('updates the snippet hint when the key picker selects a different key', async () => {
    const user = userEvent.setup();
    render(
      <SdkQuickstartPanel
        keys={[
          makeKey({ id: 'key-1', name: 'Production', last4: 'a1c4' }),
          makeKey({ id: 'key-2', name: 'Local dev', last4: '2f8e' }),
        ]}
        loading={false}
      />,
    );

    // Default is the first active key.
    expect(screen.getByLabelText('SDK init snippet').textContent).toContain('sk_live_…a1c4');

    // Open the Radix select and choose the second item.
    await user.click(screen.getByLabelText('Select API key for snippet'));
    await user.click(await screen.findByText(/Local dev/));

    await waitFor(() => {
      expect(screen.getByLabelText('SDK init snippet').textContent).toContain('sk_live_…2f8e');
    });
  });

  it('renders the View full SDK README link pointing at the npm page', () => {
    render(<SdkQuickstartPanel keys={[makeKey()]} loading={false} />);

    const link = screen.getByLabelText('View full SDK README') as HTMLAnchorElement;
    expect(link.href).toBe('https://www.npmjs.com/package/@vibefollow/sdk');
    expect(link.target).toBe('_blank');
    expect(link.rel).toContain('noreferrer');
  });
});
