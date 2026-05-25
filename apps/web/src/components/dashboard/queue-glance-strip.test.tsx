import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueueGlanceStrip } from './queue-glance-strip';
import type { Draft } from '@/lib/drafts-client';

function makeDraft(id: string, status: Draft['status'], overrides: Partial<Draft> = {}): Draft {
  const now = new Date().toISOString();
  return {
    id,
    projectId: 'p-1',
    trackedUserId: 'u-1',
    triggerRule: 'welcome',
    status,
    subject: 'subj',
    bodyHtml: '<p>x</p>',
    bodyText: 'x',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: 0.8,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: now,
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe('QueueGlanceStrip', () => {
  it('counts escalated drafts under "Needs review"', () => {
    const drafts = [
      makeDraft('a', 'escalated'),
      makeDraft('b', 'escalated'),
      makeDraft('c', 'pending'),
    ];
    render(
      <MemoryRouter>
        <QueueGlanceStrip drafts={drafts} />
      </MemoryRouter>,
    );
    const tile = screen.getByTestId('queue-glance-tile-needs_review');
    expect(tile.textContent).toContain('Needs review');
    expect(tile.textContent).toContain('2');
  });

  it('counts pending drafts under "Sending soon"', () => {
    const drafts = [
      makeDraft('a', 'pending'),
      makeDraft('b', 'pending'),
      makeDraft('c', 'pending'),
      makeDraft('d', 'escalated'),
    ];
    render(
      <MemoryRouter>
        <QueueGlanceStrip drafts={drafts} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('queue-glance-tile-sending_soon').textContent).toContain('3');
  });

  it('counts auto_sent drafts in the last 7 days under "Sent · 7d"', () => {
    const now = Date.now();
    const sixDaysAgo = new Date(now - 6 * 24 * 60 * 60 * 1000).toISOString();
    const tenDaysAgo = new Date(now - 10 * 24 * 60 * 60 * 1000).toISOString();
    const drafts = [
      makeDraft('a', 'auto_sent', { sentAt: sixDaysAgo }),
      makeDraft('b', 'auto_sent', { sentAt: sixDaysAgo }),
      // Outside the 7-day window — should NOT count.
      makeDraft('c', 'auto_sent', { sentAt: tenDaysAgo }),
    ];
    render(
      <MemoryRouter>
        <QueueGlanceStrip drafts={drafts} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('queue-glance-tile-sent_7d').textContent).toContain('2');
  });

  it('all three tiles link to /projects/queue', () => {
    render(
      <MemoryRouter>
        <QueueGlanceStrip drafts={[]} />
      </MemoryRouter>,
    );
    const tiles = ['needs_review', 'sending_soon', 'sent_7d'];
    for (const key of tiles) {
      const link = screen.getByTestId(`queue-glance-tile-${key}`);
      expect(link.getAttribute('href')).toBe('/projects/queue');
    }
  });

  it('renders zero counts gracefully for an empty queue', () => {
    render(
      <MemoryRouter>
        <QueueGlanceStrip drafts={[]} />
      </MemoryRouter>,
    );
    expect(screen.getByTestId('queue-glance-tile-needs_review').textContent).toContain('0');
    expect(screen.getByTestId('queue-glance-tile-sending_soon').textContent).toContain('0');
    expect(screen.getByTestId('queue-glance-tile-sent_7d').textContent).toContain('0');
  });
});
