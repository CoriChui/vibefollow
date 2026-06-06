import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { PipelineStrip } from './pipeline-strip';

const counts = {
  drafting: 5,
  needsReview: 3,
  sendingSoon: 2,
  sent: 199,
  replies: 0,
  converted: 12,
};

describe('PipelineStrip', () => {
  it('renders every stage with its count', () => {
    render(
      <MemoryRouter>
        <PipelineStrip counts={counts} />
      </MemoryRouter>,
    );
    expect(screen.getByText(/needs review/i)).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText(/converted/i)).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });
  it('deep-links each stage into the queue filtered by its status', () => {
    render(
      <MemoryRouter>
        <PipelineStrip counts={counts} />
      </MemoryRouter>,
    );
    expect(screen.getByRole('link', { name: /needs review/i }).getAttribute('href')).toBe(
      '/projects/queue?tab=escalated',
    );
    expect(screen.getByRole('link', { name: /drafting/i }).getAttribute('href')).toBe(
      '/projects/queue?tab=pending',
    );
    expect(screen.getByRole('link', { name: /sent/i }).getAttribute('href')).toBe(
      '/projects/queue?tab=auto_sent',
    );
  });
});
