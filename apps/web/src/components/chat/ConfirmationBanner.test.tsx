import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ConfirmationBanner } from './ConfirmationBanner';

function makeProps(overrides?: Partial<React.ComponentProps<typeof ConfirmationBanner>>) {
  return {
    toolUseId: 'tool-use-1',
    toolName: 'af_pause_user',
    args: { mode: 'single', userId: 'user-abc-123' },
    token: 'tok.abc123',
    onConfirm: vi.fn().mockResolvedValue(undefined),
    onDismiss: vi.fn(),
    ...overrides,
  };
}

import React from 'react';

describe('ConfirmationBanner', () => {
  it('renders human-friendly title for af_pause_user single mode', () => {
    render(<ConfirmationBanner {...makeProps()} />);
    expect(screen.getByTestId('confirmation-banner')).toBeInTheDocument();
    expect(screen.getByText(/pause user user-abc-123/i)).toBeInTheDocument();
  });

  it('renders human-friendly title for af_pause_user cohort mode', () => {
    render(
      <ConfirmationBanner
        {...makeProps({
          args: { mode: 'cohort', cohort: { lifecycleStage: 'trial' } },
        })}
      />,
    );
    // Wire-name `mode: 'cohort'` stays in args; founder-facing label now
    // renders as "cluster" per the UI rename.
    expect(screen.getByText(/pause users \(cluster:/i)).toBeInTheDocument();
  });

  it('renders fallback label for unknown tool', () => {
    render(
      <ConfirmationBanner
        {...makeProps({
          toolName: 'af_revoke_api_key',
          args: { keyId: 'key-1' },
        })}
      />,
    );
    expect(screen.getByText(/af_revoke_api_key/i)).toBeInTheDocument();
  });

  it('calls onConfirm when Confirm button is clicked', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);
    render(<ConfirmationBanner {...makeProps({ onConfirm })} />);
    fireEvent.click(screen.getByTestId('confirmation-confirm-btn'));
    // Give microtask a tick
    await vi.waitFor(() => {
      expect(onConfirm).toHaveBeenCalledTimes(1);
    });
  });

  it('calls onDismiss when Cancel button is clicked', () => {
    const onDismiss = vi.fn();
    render(<ConfirmationBanner {...makeProps({ onDismiss })} />);
    fireEvent.click(screen.getByTestId('confirmation-cancel-btn'));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it('renders Confirm and Cancel buttons', () => {
    render(<ConfirmationBanner {...makeProps()} />);
    expect(screen.getByTestId('confirmation-confirm-btn')).toBeInTheDocument();
    expect(screen.getByTestId('confirmation-cancel-btn')).toBeInTheDocument();
  });
});
