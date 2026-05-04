import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Audience } from '@/lib/api/audiences';

// ── localStorage shim ─────────────────────────────────────────────────────────
const _localStorageStore: Record<string, string> = {};
const _localStorageMock = {
  getItem: (key: string): string | null => _localStorageStore[key] ?? null,
  setItem: (key: string, value: string): void => {
    _localStorageStore[key] = value;
  },
  removeItem: (key: string): void => {
    delete _localStorageStore[key];
  },
  clear: (): void => {
    for (const k of Object.keys(_localStorageStore)) {
      delete _localStorageStore[k];
    }
  },
};
Object.defineProperty(globalThis, 'localStorage', {
  value: _localStorageMock,
  writable: true,
  configurable: true,
});
// ─────────────────────────────────────────────────────────────────────────────

// Mock audiences API
vi.mock('@/lib/api/audiences', () => ({
  deleteAudience: vi.fn(),
  listAudiences: vi.fn(),
  saveAudience: vi.fn(),
}));

const audiencesApi = await import('@/lib/api/audiences');
const { AudienceChip } = await import('./audience-chip');

function makeAudience(overrides: Partial<Audience> = {}): Audience {
  return {
    id: 'aud-1',
    projectId: 'proj-1',
    name: 'Power users',
    predicateJson: {},
    cachedCount: 42,
    cachedAt: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
    createdAt: '2025-01-01T00:00:00Z',
    updatedAt: '2025-01-01T00:00:00Z',
    ...overrides,
  };
}

describe('AudienceChip', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders the audience name', () => {
    render(<AudienceChip audience={makeAudience()} projectId="proj-1" onSelect={vi.fn()} />);
    expect(screen.getByText('Power users')).toBeInTheDocument();
  });

  it('renders the cachedCount badge', () => {
    render(
      <AudienceChip
        audience={makeAudience({ cachedCount: 123 })}
        projectId="proj-1"
        onSelect={vi.fn()}
      />,
    );
    expect(screen.getByText('123')).toBeInTheDocument();
  });

  it('does not render a count badge when cachedCount is null', () => {
    render(
      <AudienceChip
        audience={makeAudience({ cachedCount: null })}
        projectId="proj-1"
        onSelect={vi.fn()}
      />,
    );
    // Only one visible text node: the audience name
    expect(screen.getByText('Power users')).toBeInTheDocument();
    expect(screen.queryByText('0')).toBeNull();
  });

  it('calls onSelect with audienceId when main button is clicked', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();
    render(
      <AudienceChip
        audience={makeAudience({ id: 'aud-42' })}
        projectId="proj-1"
        onSelect={onSelect}
      />,
    );
    await user.click(screen.getByText('Power users'));
    expect(onSelect).toHaveBeenCalledWith('aud-42');
  });

  it('reflects selected state via aria-pressed', () => {
    render(
      <AudienceChip
        audience={makeAudience()}
        projectId="proj-1"
        onSelect={vi.fn()}
        selected={true}
      />,
    );
    const btn = screen.getByText('Power users').closest('button');
    expect(btn).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the … menu on menu button click', async () => {
    const user = userEvent.setup();
    render(<AudienceChip audience={makeAudience()} projectId="proj-1" onSelect={vi.fn()} />);
    const menuBtn = screen.getByLabelText(/audience options for power users/i);
    await user.click(menuBtn);
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /delete audience/i })).toBeInTheDocument();
  });

  it('calls deleteAudience and invokes onDeleted when delete is confirmed', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(audiencesApi.deleteAudience).mockResolvedValue(undefined);
    const onDeleted = vi.fn();

    render(
      <AudienceChip
        audience={makeAudience({ id: 'aud-99' })}
        projectId="proj-1"
        onSelect={vi.fn()}
        onDeleted={onDeleted}
      />,
    );

    const menuBtn = screen.getByLabelText(/audience options/i);
    await user.click(menuBtn);
    const deleteBtn = screen.getByRole('menuitem', { name: /delete audience/i });
    await user.click(deleteBtn);

    await waitFor(() => {
      expect(audiencesApi.deleteAudience).toHaveBeenCalledWith('proj-1', 'aud-99');
      expect(onDeleted).toHaveBeenCalledWith('aud-99');
    });
  });

  it('does NOT delete when confirm is cancelled', async () => {
    const user = userEvent.setup();
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(audiencesApi.deleteAudience).mockResolvedValue(undefined);
    const onDeleted = vi.fn();

    render(
      <AudienceChip
        audience={makeAudience()}
        projectId="proj-1"
        onSelect={vi.fn()}
        onDeleted={onDeleted}
      />,
    );

    const menuBtn = screen.getByLabelText(/audience options/i);
    await user.click(menuBtn);
    const deleteBtn = screen.getByRole('menuitem', { name: /delete audience/i });
    await user.click(deleteBtn);

    expect(audiencesApi.deleteAudience).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });
});
