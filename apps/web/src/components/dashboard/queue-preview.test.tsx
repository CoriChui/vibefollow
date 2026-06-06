import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { QueuePreview } from './queue-preview';
import type { Draft } from '@/lib/drafts-client';

function makeDraft(id: string, overrides: Partial<Draft> = {}): Draft {
  const now = new Date().toISOString();
  return {
    id,
    projectId: 'p-1',
    trackedUserId: 'u-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: `Subject ${id}`,
    bodyHtml: '<p>body</p>',
    bodyText: 'body',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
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

const drafts = [
  makeDraft('d1', {
    subject: 'Welcome to Acme',
    trackedUserEmail: 'alice@acme.io',
    status: 'pending',
  }),
  makeDraft('d2', {
    subject: 'Trial ending',
    trackedUserEmail: 'bob@acme.io',
    status: 'escalated',
  }),
];

describe('QueuePreview', () => {
  it('renders the drafts and a see-all link to the queue', () => {
    render(
      <MemoryRouter>
        <QueuePreview drafts={drafts} total={377} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Welcome to Acme')).toBeInTheDocument();
    expect(screen.getByText('Trial ending')).toBeInTheDocument();
    const link = screen.getByRole('link', { name: /see all 377/i });
    expect(link.getAttribute('href')).toBe('/projects/queue');
  });

  it('shows an empty state when total is 0', () => {
    render(
      <MemoryRouter>
        <QueuePreview drafts={[]} total={0} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/no drafts yet/i)).toBeInTheDocument();
  });

  it('renders a status pill for each draft', () => {
    render(
      <MemoryRouter>
        <QueuePreview drafts={drafts} total={377} />
      </MemoryRouter>,
    );
    // pending pill label — matches statusLabel('pending') → 'Pending'
    expect(screen.getByText('Pending')).toBeInTheDocument();
    // escalated pill label — matches statusLabel('escalated') → 'Escalated'
    expect(screen.getByText('Escalated')).toBeInTheDocument();
  });

  it('shows recipient email when present', () => {
    render(
      <MemoryRouter>
        <QueuePreview drafts={drafts} total={377} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/alice@acme\.io/)).toBeInTheDocument();
  });

  it('renders only the first 3 drafts from a longer list', () => {
    const many = [
      makeDraft('a', { subject: 'Draft A' }),
      makeDraft('b', { subject: 'Draft B' }),
      makeDraft('c', { subject: 'Draft C' }),
      makeDraft('d', { subject: 'Draft D' }),
    ];
    render(
      <MemoryRouter>
        <QueuePreview drafts={many} total={4} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Draft A')).toBeInTheDocument();
    expect(screen.getByText('Draft B')).toBeInTheDocument();
    expect(screen.getByText('Draft C')).toBeInTheDocument();
    expect(screen.queryByText('Draft D')).not.toBeInTheDocument();
  });

  it('still renders the header in the empty state', () => {
    render(
      <MemoryRouter>
        <QueuePreview drafts={[]} total={0} />
      </MemoryRouter>,
    );
    expect(screen.getByText('Your queue')).toBeInTheDocument();
  });
});
