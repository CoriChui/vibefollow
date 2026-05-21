/**
 * useFirstMomentCelebration — surfaces a "first time you did X"
 * celebration banner on the dashboard.
 *
 * Watches four milestones derived from already-fetched dashboard
 * data (no extra requests):
 *
 *   draft   — first AI-generated draft landed in the queue
 *   send    — first email actually went out
 *   reply   — first inbound reply tone-classified
 *   positive — first POSITIVE-toned reply
 *
 * Each milestone surfaces exactly once per founder per project; the
 * dismissal state lives in localStorage under
 * `arm.celebrated.<projectId>.<milestone>`. Marked-as-shown happens
 * as soon as the banner renders so a quick refresh doesn't re-fire.
 *
 * Returns the currently-active celebration (highest-priority unseen
 * milestone) and a `dismiss()` callback the banner wires up.
 */

import { useEffect, useMemo, useState } from 'react';

export type MilestoneKind = 'draft' | 'send' | 'reply' | 'positive';

export interface Celebration {
  kind: MilestoneKind;
  eyebrow: string;
  title: string;
  body: string;
  cta?: { label: string; href: string };
}

interface Args {
  projectId: string | null;
  hasDraft: boolean;
  hasSend: boolean;
  hasReply: boolean;
  hasPositiveReply: boolean;
}

interface State {
  active: Celebration | null;
  dismiss: () => void;
}

// Highest-priority unseen milestone first. We celebrate one at a
// time — bombarding a founder with four toasts the moment they hit
// activation would be annoying. The unseen ones queue: dismiss
// the current banner → the next-most-recent unseen milestone
// appears on next render.
const ORDER: MilestoneKind[] = ['positive', 'reply', 'send', 'draft'];

function storageKey(projectId: string, kind: MilestoneKind): string {
  return `arm.celebrated.${projectId}.${kind}`;
}

function readSeen(projectId: string, kind: MilestoneKind): boolean {
  try {
    return globalThis.localStorage?.getItem(storageKey(projectId, kind)) === '1';
  } catch {
    return false;
  }
}

function writeSeen(projectId: string, kind: MilestoneKind): void {
  try {
    globalThis.localStorage?.setItem(storageKey(projectId, kind), '1');
  } catch {
    // ignore (private mode, etc.)
  }
}

const COPY: Record<MilestoneKind, Omit<Celebration, 'kind'>> = {
  draft: {
    eyebrow: 'First!',
    title: 'Your first AI draft is live.',
    body: 'The AI revenue manager just generated its first email. Review it before autopilot delivers it — or let it ship.',
    cta: { label: 'Review draft', href: '/projects/queue?status=pending' },
  },
  send: {
    eyebrow: 'First!',
    title: 'First email out the door.',
    body: 'Autopilot just delivered your first message. Replies and engagement signals will start arriving any time now.',
    cta: { label: 'Open queue', href: '/projects/queue' },
  },
  reply: {
    eyebrow: 'First!',
    title: 'Your first reply arrived.',
    body: 'The AI tone-classified it the moment it landed. Negative replies auto-pause further sends to that user.',
    cta: { label: 'See reply', href: '/projects/replies' },
  },
  positive: {
    eyebrow: 'First!',
    title: 'First positive reply.',
    body: 'A user responded warmly to one of your AI-drafted emails. The flywheel is officially turning.',
    cta: { label: 'Read it', href: '/projects/replies' },
  },
};

export function useFirstMomentCelebration({
  projectId,
  hasDraft,
  hasSend,
  hasReply,
  hasPositiveReply,
}: Args): State {
  // Bump on dismiss so we recompute `active` against the freshly-
  // written localStorage state without re-fetching anything.
  const [bump, setBump] = useState(0);

  const active = useMemo<Celebration | null>(() => {
    if (!projectId) return null;
    const achieved: Record<MilestoneKind, boolean> = {
      draft: hasDraft,
      send: hasSend,
      reply: hasReply,
      positive: hasPositiveReply,
    };
    for (const kind of ORDER) {
      if (!achieved[kind]) continue;
      if (readSeen(projectId, kind)) continue;
      return { kind, ...COPY[kind] };
      // (`bump` participates in the closure via the dependency list
      // below — re-evaluating after dismiss returns the next unseen
      // milestone, or null when nothing is left.)
    }
    return null;
  }, [projectId, hasDraft, hasSend, hasReply, hasPositiveReply, bump]);

  // Mark-as-shown on render so a refresh during the same milestone
  // doesn't double-fire. We do this in an effect (not during render)
  // to keep render pure.
  useEffect(() => {
    if (!projectId || !active) return;
    writeSeen(projectId, active.kind);
  }, [projectId, active]);

  return {
    active,
    dismiss: () => setBump((n) => n + 1),
  };
}
