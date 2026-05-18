/**
 * <DevelopersSection /> — Phase Dev1 of the Vibefollow Developers settings
 * page. Lives inside `routes/projects/settings.tsx` at the `#developers`
 * anchor on the Integrations tab.
 *
 *  - Owns the list of `ApiKeyListItem`s and passes it to both the API Keys
 *    panel (mutates it via revoke / create) and the SDK Quickstart panel
 *    (renders a key picker for the snippet comment hint).
 *  - Orchestrates the Create → Reveal dialog chain. The IssuedApiKey
 *    (including one-time plaintext) lives in local state ONLY long enough
 *    for the RevealKeyDialog to show it; once the founder dismisses the
 *    dialog we drop it and surface a non-blocking warning banner.
 *  - Renders the static `<ComingSoonBlock />` below the two panels.
 */
import { useCallback, useEffect, useState } from 'react';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { listApiKeys, type ApiKeyListItem, type IssuedApiKey } from '@/lib/api-keys-client';
import { ApiKeysPanel } from './api-keys-panel';
import { SdkQuickstartPanel } from './sdk-quickstart-panel';
import { CreateKeyDialog } from './create-key-dialog';
import { RevealKeyDialog } from './reveal-key-dialog';
import { WebhooksPanel } from './webhooks-panel';

const COMING_SOON_ITEMS = [
  'Live event log — tail the events your backend has sent in the last 24 h',
  'Sandbox / test mode — separate `sk_test_…` keys that hit an isolated environment',
];

interface DevelopersSectionProps {
  projectId: string;
}

export function DevelopersSection({ projectId }: DevelopersSectionProps) {
  const [keys, setKeys] = useState<ApiKeyListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [revealIssued, setRevealIssued] = useState<IssuedApiKey | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const load = useCallback(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    listApiKeys(projectId)
      .then((rows) => {
        if (cancelled) return;
        // Only show ACTIVE ingest keys here. MCP keys live in their own
        // section (<McpKeysSection />). Revoked keys are hidden — the
        // founder asked for the UI to forget them post-revoke; they're
        // still persisted server-side for audit.
        setKeys(rows.filter((k) => k.keyType === 'ingest' && k.status === 'active'));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load API keys');
      })
      .finally(() => {
        if (cancelled) return;
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  useEffect(() => {
    const cancel = load();
    return cancel;
  }, [load]);

  function handleIssued(issued: IssuedApiKey) {
    // Optimistically insert the new key so both panels reflect it immediately.
    setKeys((prev) => [
      {
        id: issued.id,
        name: issued.name,
        last4: issued.last4,
        keyType: issued.keyType,
        scopes: issued.scopes,
        status: issued.status,
        lastUsedAt: null,
        createdAt: issued.createdAt,
        revokedAt: null,
      },
      ...prev,
    ]);
    setRevealIssued(issued);
  }

  function handleAfterReveal(warning: string) {
    setToast(warning);
    // Auto-dismiss the warning so it doesn't linger forever.
    setTimeout(() => setToast(null), 8000);
  }

  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-7" id="developers">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          Developers
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          Developers
        </h2>
        <p className="text-[13px] text-charcoal-soft leading-[1.55]">
          Wire your product into Vibefollow. Manage ingest API keys, install the SDK, and subscribe
          your backend to delivery events. Live event logs are still on the way.
        </p>
      </div>

      {toast && (
        <div
          className="rounded-card border-[1.5px] border-orange bg-orange/5 px-4 py-3 flex items-start justify-between gap-3"
          role="status"
        >
          <p className="text-[13px] text-charcoal">{toast}</p>
          <button
            type="button"
            onClick={() => setToast(null)}
            className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal"
            aria-label="Dismiss notice"
          >
            Dismiss
          </button>
        </div>
      )}

      <ApiKeysPanel
        projectId={projectId}
        keys={keys}
        loading={loading}
        error={error}
        onRetry={() => {
          load();
        }}
        onChange={setKeys}
        onCreateClick={() => setCreateOpen(true)}
      />

      <div className="h-px bg-line" />

      <SdkQuickstartPanel keys={keys} loading={loading} />

      <div className="h-px bg-line" />

      <WebhooksPanel projectId={projectId} />

      <div className="h-px bg-line" />

      <ComingSoonBlock />

      <CreateKeyDialog
        projectId={projectId}
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        onIssued={handleIssued}
      />

      <RevealKeyDialog
        issued={revealIssued}
        onClose={() => setRevealIssued(null)}
        onAfterClose={handleAfterReveal}
      />
    </Card>
  );
}

// ── Coming soon block ────────────────────────────────────────────────────────

function ComingSoonBlock() {
  return (
    <div className="space-y-2">
      <Eyebrow tone="rust" prefix="arrow">
        Coming soon
      </Eyebrow>
      <ul
        className="rounded-card border-[1.5px] border-dashed border-line bg-cream-warm/40 px-5 py-4 space-y-1.5"
        aria-label="Coming soon"
      >
        {COMING_SOON_ITEMS.map((item) => (
          <li key={item} className="text-[13px] text-charcoal-soft leading-[1.5]">
            <span className="text-charcoal mr-2">•</span>
            {item}
          </li>
        ))}
      </ul>
    </div>
  );
}
