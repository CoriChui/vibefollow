import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';

// Mock unsubscribe-client before importing the component
const mockSubmitUnsubscribe = vi.fn();
vi.mock('../lib/unsubscribe-client', () => ({
  submitUnsubscribe: (...args: Parameters<typeof mockSubmitUnsubscribe>) =>
    mockSubmitUnsubscribe(...args),
}));

import { Unsubscribe } from './unsubscribe';

function renderUnsubscribe(token = 'valid-token') {
  return render(
    <MemoryRouter initialEntries={[`/unsubscribe/${token}`]}>
      <Routes>
        <Route path="/unsubscribe/:token" element={<Unsubscribe />} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('Unsubscribe page', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows submitting state while the request is in flight', () => {
    // Never resolves — stays in submitting state
    mockSubmitUnsubscribe.mockReturnValue(new Promise(() => {}));
    renderUnsubscribe();
    expect(screen.getByRole('status')).toHaveTextContent(/processing your unsubscribe/i);
  });

  it('shows success state with the email after a successful unsubscribe', async () => {
    mockSubmitUnsubscribe.mockResolvedValueOnce({
      ok: true,
      suppressed: true,
      email: 'user@example.com',
    });
    renderUnsubscribe();

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /you're off the list/i })).toBeInTheDocument();
    });
    expect(screen.getByText('user@example.com')).toBeInTheDocument();
  });

  it('calls submitUnsubscribe with the token from the URL', async () => {
    mockSubmitUnsubscribe.mockResolvedValueOnce({
      ok: true,
      suppressed: true,
      email: 'someone@example.com',
    });
    renderUnsubscribe('abc-token-123');

    await waitFor(() => {
      expect(mockSubmitUnsubscribe).toHaveBeenCalledWith('abc-token-123');
    });
  });

  it('shows error state with message on failure', async () => {
    mockSubmitUnsubscribe.mockRejectedValueOnce(new Error('Token has expired'));
    renderUnsubscribe();

    await waitFor(() => {
      expect(screen.getByRole('alert')).toHaveTextContent('Token has expired');
    });
  });

  it('renders a retry button in error state that re-submits', async () => {
    const user = userEvent.setup();
    // First call fails, second call succeeds
    mockSubmitUnsubscribe
      .mockRejectedValueOnce(new Error('Token has expired'))
      .mockResolvedValueOnce({ ok: true, suppressed: true, email: 'user@example.com' });

    renderUnsubscribe();

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /try again/i })).toBeInTheDocument();
    });

    await user.click(screen.getByRole('button', { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByRole('heading', { name: /you're off the list/i })).toBeInTheDocument();
    });
    expect(mockSubmitUnsubscribe).toHaveBeenCalledTimes(2);
  });

  it('renders without any auth context (no AuthProvider required)', () => {
    // Render directly in a plain MemoryRouter with no AuthProvider — must not throw
    mockSubmitUnsubscribe.mockReturnValue(new Promise(() => {}));
    expect(() => renderUnsubscribe()).not.toThrow();
  });
});
