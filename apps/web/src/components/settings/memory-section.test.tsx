/**
 * MemorySection — render + interaction smoke.
 *
 * Mounts the component against a mocked memory-client and confirms the
 * headline, list rendering, and add+delete flows wire through. The
 * end-to-end backend path (POST /sources/text → chunks → DELETE) is
 * already covered by services/api specs and a separate curl smoke; this
 * test only asserts the React surface.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type { KnowledgeSource } from '@/lib/memory-client';

vi.mock('@/lib/memory-client', () => ({
  listMemoryNotes: vi.fn(),
  addMemoryNote: vi.fn(),
  deleteMemoryNote: vi.fn(),
}));

const { listMemoryNotes, addMemoryNote, deleteMemoryNote } = await import('@/lib/memory-client');
const { MemorySection } = await import('./memory-section');

const sample: KnowledgeSource = {
  id: 'note-1',
  type: 'text',
  status: 'client_added',
  title: 'Refund policy',
  url: null,
  filename: null,
  mimeType: null,
  createdAt: '2026-05-20T16:00:00Z',
  updatedAt: '2026-05-20T16:00:00Z',
};

describe('MemorySection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('renders exactly one section-level heading (h2) — no duplicate header', async () => {
    vi.mocked(listMemoryNotes).mockResolvedValue([]);
    const { container } = render(<MemorySection projectId="p1" />);
    // SettingsSection renders a single <h2>; confirm no second h2 or h3 leaks
    // from a bespoke inner header. An <h3> for "Add a note" is expected to be
    // gone — it was replaced by the Eyebrow sub-label.
    const h2s = container.querySelectorAll('h2');
    expect(h2s).toHaveLength(1);
    expect(h2s[0].textContent).toMatch(/Anything the AI should remember/);
  });

  it('renders the eyebrow, headline, and empty state', async () => {
    vi.mocked(listMemoryNotes).mockResolvedValue([]);
    render(<MemorySection projectId="p1" />);
    expect(screen.getByText('Company memory')).toBeTruthy();
    expect(screen.getByText('Anything the AI should remember')).toBeTruthy();
    await waitFor(() => {
      expect(screen.getByText(/No memory notes yet/)).toBeTruthy();
    });
  });

  it('renders an existing note with the title and an explicit Delete button', async () => {
    vi.mocked(listMemoryNotes).mockResolvedValue([sample]);
    render(<MemorySection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText('Refund policy')).toBeTruthy();
    });
    expect(screen.getByLabelText(/Delete memory note Refund policy/)).toBeTruthy();
  });

  it('saves a new note and reloads the list', async () => {
    vi.mocked(listMemoryNotes).mockResolvedValueOnce([]).mockResolvedValueOnce([sample]);
    vi.mocked(addMemoryNote).mockResolvedValue({ id: 'note-1' });
    render(<MemorySection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText(/No memory notes yet/)).toBeTruthy();
    });
    const titleInput = screen.getByLabelText('Memory note title') as HTMLInputElement;
    const contentInput = screen.getByLabelText('Memory note content') as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: 'Refund policy' } });
    fireEvent.change(contentInput, {
      target: { value: 'We offer 14-day refunds with no questions asked.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Save note/ }));
    await waitFor(() => {
      expect(addMemoryNote).toHaveBeenCalledWith(
        'p1',
        'Refund policy',
        'We offer 14-day refunds with no questions asked.',
      );
    });
    await waitFor(() => {
      expect(screen.getByText('Refund policy')).toBeTruthy();
    });
  });

  it('rejects short content before hitting the API', async () => {
    vi.mocked(listMemoryNotes).mockResolvedValue([]);
    render(<MemorySection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText(/No memory notes yet/)).toBeTruthy();
    });
    const titleInput = screen.getByLabelText('Memory note title') as HTMLInputElement;
    const contentInput = screen.getByLabelText('Memory note content') as HTMLTextAreaElement;
    fireEvent.change(titleInput, { target: { value: 'Tiny' } });
    fireEvent.change(contentInput, { target: { value: 'short' } });
    fireEvent.click(screen.getByRole('button', { name: /Save note/ }));
    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeTruthy();
    });
    expect(addMemoryNote).not.toHaveBeenCalled();
  });

  it('deletes a note when confirm() returns true', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true);
    vi.mocked(listMemoryNotes).mockResolvedValueOnce([sample]).mockResolvedValueOnce([]);
    vi.mocked(deleteMemoryNote).mockResolvedValue();
    render(<MemorySection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText('Refund policy')).toBeTruthy();
    });
    fireEvent.click(screen.getByLabelText(/Delete memory note Refund policy/));
    await waitFor(() => {
      expect(deleteMemoryNote).toHaveBeenCalledWith('p1', 'note-1');
    });
    await waitFor(() => {
      expect(screen.getByText(/No memory notes yet/)).toBeTruthy();
    });
    confirmSpy.mockRestore();
  });

  it('does not delete when confirm() returns false', async () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    vi.mocked(listMemoryNotes).mockResolvedValue([sample]);
    render(<MemorySection projectId="p1" />);
    await waitFor(() => {
      expect(screen.getByText('Refund policy')).toBeTruthy();
    });
    fireEvent.click(screen.getByLabelText(/Delete memory note Refund policy/));
    expect(deleteMemoryNote).not.toHaveBeenCalled();
    confirmSpy.mockRestore();
  });
});
