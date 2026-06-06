import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { InsightAlert } from './insight-alert';

const routeInsight = {
  id: 'i1',
  kind: 'dkim_blocking',
  severity: 'urgent',
  title: 'Verify your domain',
  body: 'Sends are blocked until DKIM is verified.',
  action: { kind: 'route', label: 'Verify domain', route: '/projects/settings' },
  generatedAt: '2026-06-06T00:00:00Z',
} as const;

describe('InsightAlert', () => {
  it('renders title + body and a route action link', () => {
    render(
      <MemoryRouter>
        <InsightAlert insight={routeInsight} onChat={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Verify your domain')).toBeInTheDocument();
    expect(screen.getByText(/blocked until DKIM/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /verify domain/i }).getAttribute('href')).toBe(
      '/projects/settings',
    );
  });

  it('fires onChat with the prompt for a chat action', () => {
    const onChat = vi.fn();
    const chatInsight = {
      ...routeInsight,
      action: { kind: 'chat', label: 'Ask Reese', prompt: 'enable lifecycle emails' } as const,
    };
    render(
      <MemoryRouter>
        <InsightAlert insight={chatInsight} onChat={onChat} />
      </MemoryRouter>,
    );
    screen.getByRole('button', { name: /ask reese/i }).click();
    expect(onChat).toHaveBeenCalledWith('enable lifecycle emails');
  });

  it('renders no action control when action is null', () => {
    render(
      <MemoryRouter>
        <InsightAlert insight={{ ...routeInsight, action: null }} onChat={vi.fn()} />
      </MemoryRouter>,
    );
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
