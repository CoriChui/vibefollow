import { describe, it, expect } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { ToolCallCard } from './ToolCallCard';
import type { ToolCall } from '@/hooks/useChatStream';

function renderCard(toolCall: ToolCall) {
  return render(
    <MemoryRouter>
      <ToolCallCard toolCall={toolCall} />
    </MemoryRouter>,
  );
}

const baseTc: ToolCall = {
  toolUseId: 'tu-1',
  name: 'query_users',
  inputDelta: '{"limit":10}',
  status: 'done',
  result: [{ id: 'u1' }],
  rowCount: 5,
  ok: true,
};

describe('ToolCallCard', () => {
  it('renders collapsed by default (body not visible)', () => {
    renderCard(baseTc);
    // Input/result section should not be visible before expanding
    expect(screen.queryByText('Input')).not.toBeInTheDocument();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });

  it('expands on click and shows tool name', () => {
    renderCard(baseTc);
    const button = screen.getByRole('button', { name: /tool call: query_users/i });
    expect(button).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.getByText('Input')).toBeInTheDocument();
  });

  it('collapses again on second click', () => {
    renderCard(baseTc);
    const button = screen.getByRole('button', { name: /tool call: query_users/i });
    fireEvent.click(button);
    expect(screen.getByText('Input')).toBeInTheDocument();
    fireEvent.click(button);
    expect(screen.queryByText('Input')).not.toBeInTheDocument();
  });

  it('shows rowCount badge', () => {
    renderCard(baseTc);
    expect(screen.getByLabelText('5 rows')).toBeInTheDocument();
  });

  it('shows status pill: done', () => {
    renderCard({ ...baseTc, status: 'done' });
    expect(screen.getByLabelText('Status: Done')).toBeInTheDocument();
  });

  it('shows status pill: executing', () => {
    renderCard({ ...baseTc, status: 'executing', result: undefined });
    expect(screen.getByLabelText('Status: Executing')).toBeInTheDocument();
  });

  it('shows status pill: error', () => {
    renderCard({ ...baseTc, status: 'error', ok: false, error: 'Permission denied', result: null });
    expect(screen.getByLabelText('Status: Error')).toBeInTheDocument();
  });

  it('shows status pill: pending', () => {
    renderCard({ ...baseTc, status: 'pending', result: undefined });
    expect(screen.getByLabelText('Status: Pending')).toBeInTheDocument();
  });

  it('shows error text when expanded and status is error', () => {
    renderCard({ ...baseTc, status: 'error', ok: false, error: 'Permission denied', result: null });
    fireEvent.click(screen.getByRole('button'));
    expect(screen.getByText('Permission denied')).toBeInTheDocument();
  });

  it('renders citation link when result has replyId', () => {
    renderCard({
      ...baseTc,
      result: { replyId: 'reply-abc' },
    });
    fireEvent.click(screen.getByRole('button'));
    const link = screen.getByRole('link', { name: /view source/i });
    expect(link).toHaveAttribute('href', '/projects/replies/reply-abc');
  });

  it('does not render citation link when result has no recognized id', () => {
    renderCard({
      ...baseTc,
      result: { someOtherField: 'value' },
    });
    fireEvent.click(screen.getByRole('button'));
    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
