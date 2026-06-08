import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { SettingsSection } from './settings-section';

describe('SettingsSection', () => {
  it('always renders eyebrow + title + children', () => {
    render(
      <SettingsSection eyebrow="Sending" title="Auto-send">
        <p>body</p>
      </SettingsSection>,
    );
    expect(screen.getByText('Sending')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Auto-send' })).toBeInTheDocument();
    expect(screen.getByText('body')).toBeInTheDocument();
  });

  it('renders NO save button when onSave is absent', () => {
    render(
      <SettingsSection eyebrow="X" title="Y">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.queryByRole('button', { name: /save/i })).not.toBeInTheDocument();
  });

  it('renders a Save button (disabled until dirty) when onSave is provided', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty={false}>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /^save$/i })).toBeDisabled();
  });

  it('enables Save when dirty and fires onSave on click', async () => {
    const onSave = vi.fn();
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={onSave} dirty>
        <p>b</p>
      </SettingsSection>,
    );
    const btn = screen.getByRole('button', { name: /^save$/i });
    expect(btn).toBeEnabled();
    btn.click();
    expect(onSave).toHaveBeenCalled();
  });

  it('shows "Saving…" + disables while saving, and a saved confirmation', () => {
    const { rerender } = render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty saving>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /saving/i })).toBeDisabled();
    rerender(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty={false} saved>
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByText(/saved/i)).toBeInTheDocument();
  });

  it('shows an inline error', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty error="Nope">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByText('Nope')).toBeInTheDocument();
  });

  it('uses a custom saveLabel', () => {
    render(
      <SettingsSection eyebrow="X" title="Y" onSave={vi.fn()} dirty saveLabel="Register domain">
        <p>b</p>
      </SettingsSection>,
    );
    expect(screen.getByRole('button', { name: /register domain/i })).toBeInTheDocument();
  });
});
