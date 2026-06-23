import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render } from '@testing-library/react';
import { MemoryRouter } from 'react-router';

const CRISP_ID = '2b0c6926-0ba7-4a05-a7cb-04871bc3c871';

// ── crisp-sdk-web mock ────────────────────────────────────────────────────────
// The widget no-ops unless Crisp reports itself injected, so default to true.
const mockConfigure = vi.fn();
const mockSetEmail = vi.fn();
const mockSetNickname = vi.fn();
const mockReset = vi.fn();
const mockShow = vi.fn();
const mockHide = vi.fn();
const mockOpen = vi.fn();
let injected = true;

vi.mock('crisp-sdk-web', () => ({
  Crisp: {
    configure: (...args: unknown[]) => mockConfigure(...args),
    isCrispInjected: () => injected,
    chat: {
      show: () => mockShow(),
      hide: () => mockHide(),
      open: () => mockOpen(),
    },
    user: {
      setEmail: (...args: unknown[]) => mockSetEmail(...args),
      setNickname: (...args: unknown[]) => mockSetNickname(...args),
    },
    session: {
      reset: () => mockReset(),
    },
  },
}));

// ── auth-context mock ─────────────────────────────────────────────────────────
let mockFounder: { id: string; email: string; name: string | null } | null = null;
vi.mock('@/lib/auth-context', () => ({
  useAuth: () => ({ founder: mockFounder }),
}));

// The website ID is read from import.meta.env at module load, so each test
// stubs the env and re-imports the module under test with a fresh registry.
async function renderCrisp(websiteId: string | undefined) {
  vi.resetModules();
  if (websiteId === undefined) {
    vi.stubEnv('VITE_CRISP_WEBSITE_ID', '');
  } else {
    vi.stubEnv('VITE_CRISP_WEBSITE_ID', websiteId);
  }
  const { CrispChat } = await import('./crisp-chat');
  return render(
    <MemoryRouter>
      <CrispChat />
    </MemoryRouter>,
  );
}

describe('CrispChat', () => {
  beforeEach(() => {
    injected = true;
    mockFounder = null;
    mockConfigure.mockClear();
    mockSetEmail.mockClear();
    mockSetNickname.mockClear();
    mockReset.mockClear();
    mockShow.mockClear();
    mockHide.mockClear();
    mockOpen.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('configures Crisp with the website ID when the env var is set', async () => {
    await renderCrisp(CRISP_ID);
    expect(mockConfigure).toHaveBeenCalledWith(CRISP_ID);
  });

  it('no-ops when the website ID env var is unset', async () => {
    await renderCrisp(undefined);
    expect(mockConfigure).not.toHaveBeenCalled();
    expect(mockSetEmail).not.toHaveBeenCalled();
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('identifies the founder by email and nickname when logged in', async () => {
    mockFounder = { id: 'f1', email: 'founder@acme.io', name: 'Ada Founder' };
    await renderCrisp(CRISP_ID);
    expect(mockSetEmail).toHaveBeenCalledWith('founder@acme.io');
    expect(mockSetNickname).toHaveBeenCalledWith('Ada Founder');
    expect(mockReset).not.toHaveBeenCalled();
  });

  it('sets the email but not a nickname when the founder has no name', async () => {
    mockFounder = { id: 'f1', email: 'founder@acme.io', name: null };
    await renderCrisp(CRISP_ID);
    expect(mockSetEmail).toHaveBeenCalledWith('founder@acme.io');
    expect(mockSetNickname).not.toHaveBeenCalled();
  });

  it('resets the Crisp session when no founder is signed in', async () => {
    mockFounder = null;
    await renderCrisp(CRISP_ID);
    expect(mockReset).toHaveBeenCalledTimes(1);
    expect(mockSetEmail).not.toHaveBeenCalled();
  });
});

describe('openCrispChat', () => {
  beforeEach(() => {
    injected = true;
    mockOpen.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('opens the widget when the website ID is set and Crisp is injected', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_CRISP_WEBSITE_ID', CRISP_ID);
    const { openCrispChat } = await import('./crisp-chat');
    openCrispChat();
    expect(mockOpen).toHaveBeenCalledTimes(1);
  });

  it('does nothing when the website ID env var is unset', async () => {
    vi.resetModules();
    vi.stubEnv('VITE_CRISP_WEBSITE_ID', '');
    const { openCrispChat } = await import('./crisp-chat');
    openCrispChat();
    expect(mockOpen).not.toHaveBeenCalled();
  });
});
