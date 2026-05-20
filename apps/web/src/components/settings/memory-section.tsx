/**
 * MemorySection — founder-editable "company memory" surface.
 *
 * Lets the founder type free-form notes that get embedded + retrieved
 * alongside the auto-imported homepage facts and uploaded PDFs. Anything
 * saved here flows into the autopilot draft prompt via the existing
 * RAG retrieval — the AI starts referencing the note within minutes.
 *
 * Backing: `text`-type KnowledgeSource rows. No new schema; the entire
 * ingest + chunk + embed + RAG pipeline already exists. This component
 * is the missing founder-facing surface.
 */

import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import {
  addMemoryNote,
  deleteMemoryNote,
  listMemoryNotes,
  type KnowledgeSource,
} from '@/lib/memory-client';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

interface Props {
  projectId: string;
}

export function MemorySection({ projectId }: Props) {
  const [notes, setNotes] = useState<KnowledgeSource[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');

  function reload(): void {
    setError(null);
    void listMemoryNotes(projectId)
      .then(setNotes)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load memory'));
  }

  useEffect(() => {
    reload();
    // reload is stable per render — intentionally omitted from deps so we
    // don't refetch on every keystroke in the form below (which causes
    // setNotes calls and re-renders of the parent).
  }, [projectId]);

  async function handleSave(e: React.FormEvent): Promise<void> {
    e.preventDefault();
    const trimmedTitle = title.trim();
    const trimmedContent = content.trim();
    if (!trimmedTitle) {
      setError('Give the note a short title (e.g. "Refund policy").');
      return;
    }
    if (trimmedContent.length < 10) {
      setError('Note is too short — write at least a sentence the AI can use.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await addMemoryNote(projectId, trimmedTitle, trimmedContent);
      setTitle('');
      setContent('');
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save note');
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(sourceId: string): Promise<void> {
    if (!confirm('Delete this note? The AI will stop referencing it within minutes.')) return;
    setBusy(true);
    try {
      await deleteMemoryNote(projectId, sourceId);
      reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete note');
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <header className="space-y-2">
        <Eyebrow tone="rust" prefix="arrow">
          Company memory
        </Eyebrow>
        <h3 className="font-serif font-bold text-[22px] tracking-[-0.02em]">
          Anything the AI should remember
        </h3>
        <p className="text-sm text-charcoal-soft max-w-[640px]">
          Type facts, policies, recent product updates, customer-specific context — anything you
          want the AI to know when drafting emails. Notes are embedded and retrieved automatically
          alongside your product facts. Update or delete anytime.
        </p>
      </header>

      {error !== null && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {/* List of existing notes */}
      {notes === null ? (
        <p className="text-sm text-charcoal-soft">Loading…</p>
      ) : notes.length === 0 ? (
        <p className="text-sm text-charcoal-soft italic">No memory notes yet.</p>
      ) : (
        <ul className="space-y-2" aria-label="Saved memory notes">
          {notes.map((note) => (
            <li
              key={note.id}
              className="flex items-start justify-between gap-4 px-4 py-3 border-[1.5px] border-line rounded-card bg-cream-warm/40"
            >
              <div className="min-w-0 flex-1">
                <div className="font-medium text-charcoal truncate">
                  {note.title ?? '(untitled)'}
                </div>
                <div className="text-[11px] font-mono uppercase tracking-[0.18em] text-charcoal-soft mt-0.5">
                  Added {DateTime.fromISO(note.createdAt).toLocaleString(DateTime.DATE_MED)}
                </div>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => void handleDelete(note.id)}
                disabled={busy}
                className="border-rust text-rust hover:bg-rust/5 flex-none"
                aria-label={`Delete memory note ${note.title ?? note.id}`}
              >
                Delete
              </Button>
            </li>
          ))}
        </ul>
      )}

      {/* Add new note */}
      <form
        onSubmit={(e) => {
          void handleSave(e);
        }}
        className="space-y-3 pt-3 border-t-[1px] border-line"
      >
        <Eyebrow tone="teal" prefix="none">
          Add a note
        </Eyebrow>
        <div className="space-y-2">
          <Input
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder='Short title — e.g. "Refund policy"'
            maxLength={500}
            disabled={busy}
            aria-label="Memory note title"
          />
          <Textarea
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="Anything the AI should know — facts, policies, customer context, recent product changes…"
            rows={4}
            disabled={busy}
            aria-label="Memory note content"
          />
        </div>
        <div className="flex justify-end">
          <Button type="submit" variant="primary" size="sm" disabled={busy}>
            {busy ? 'Saving…' : 'Save note'}
          </Button>
        </div>
      </form>
    </Card>
  );
}
