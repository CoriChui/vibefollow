import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { DataCard } from './data-card';

describe('DataCard', () => {
  it('renders each slot', () => {
    render(
      <DataCard>
        <DataCard.Primary>jane@acme.io</DataCard.Primary>
        <DataCard.Secondary>Signed up 2 days ago</DataCard.Secondary>
        <DataCard.Meta>engagement 72</DataCard.Meta>
        <DataCard.Actions>
          <button type="button">Menu</button>
        </DataCard.Actions>
      </DataCard>,
    );
    expect(screen.getByText('jane@acme.io')).toBeInTheDocument();
    expect(screen.getByText('Signed up 2 days ago')).toBeInTheDocument();
    expect(screen.getByText('engagement 72')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Menu' })).toBeInTheDocument();
  });

  it('fires onClick when the card is tapped', () => {
    const onClick = vi.fn();
    render(
      <DataCard onClick={onClick} ariaLabel="Open jane">
        <DataCard.Primary>jane@acme.io</DataCard.Primary>
      </DataCard>,
    );
    fireEvent.click(screen.getByLabelText('Open jane'));
    expect(onClick).toHaveBeenCalledOnce();
  });

  it('does NOT fire onClick when the tap originates in Actions', () => {
    const onClick = vi.fn();
    const actionClick = vi.fn();
    render(
      <DataCard onClick={onClick} ariaLabel="Open jane">
        <DataCard.Primary>jane@acme.io</DataCard.Primary>
        <DataCard.Actions>
          <button type="button" onClick={actionClick}>
            Kebab
          </button>
        </DataCard.Actions>
      </DataCard>,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Kebab' }));
    expect(actionClick).toHaveBeenCalledOnce();
    expect(onClick).not.toHaveBeenCalled();
  });

  it('is keyboard-accessible: Enter and Space activate', () => {
    const onClick = vi.fn();
    render(
      <DataCard onClick={onClick} ariaLabel="Open row">
        <DataCard.Primary>row</DataCard.Primary>
      </DataCard>,
    );
    const card = screen.getByLabelText('Open row');
    fireEvent.keyDown(card, { key: 'Enter' });
    fireEvent.keyDown(card, { key: ' ' });
    expect(onClick).toHaveBeenCalledTimes(2);
  });

  it('is not interactive when no onClick provided (no role=button)', () => {
    render(
      <DataCard>
        <DataCard.Primary>read-only</DataCard.Primary>
      </DataCard>,
    );
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
