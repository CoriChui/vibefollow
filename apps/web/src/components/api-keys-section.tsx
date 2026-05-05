import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pill } from '@/components/ui/badge';
import { Eyebrow } from '@/components/ui/eyebrow';
import {
  listApiKeys,
  createApiKey,
  revokeApiKey,
  type ApiKey,
  type ApiKeyListItem,
} from '@/lib/onboarding-client';

function relativeTime(iso: string): string {
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

function buildIngestSnippet(plaintext: string, apiUrl: string): string {
  return [
    `curl -X POST '${apiUrl}/v1/users' \\`,
    `  -H 'Authorization: Bearer ${plaintext}' \\`,
    `  -H 'Content-Type: application/json' \\`,
    `  -d '{"externalId":"user_123","email":"jane@example.com"}'`,
  ].join('\n');
}

// ── Issue form ────────────────────────────────────────────────────────────────

interface IssueFormProps {
  projectId: string;
  onIssued: (issued: ApiKey) => void;
}

function IssueForm({ projectId, onIssued }: IssueFormProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setName('');
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) {
      setError('Key name is required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const issued = await createApiKey(projectId, trimmed);
      onIssued(issued);
      reset();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue API key');
    } finally {
      setSubmitting(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="font-mono text-[11px] uppercase tracking-[0.12em] text-teal-deep hover:opacity-70"
        aria-label="Issue a new API key"
      >
        + Issue API key
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      className="rounded-card border-[1.5px] border-teal/40 bg-teal/5 p-4 space-y-4"
      aria-label="Issue API key form"
    >
      <div>
        <Label
          htmlFor="api-key-name"
          className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
        >
          Key name
        </Label>
        <Input
          id="api-key-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Production backend"
          className="mt-1 h-8 font-mono text-sm"
          aria-label="API key name"
        />
        <p className="mt-1.5 text-[11px] font-mono text-charcoal-soft">
          Names are for your reference only. Use one key per environment (e.g. <em>staging</em>,{' '}
          <em>production</em>) so you can revoke them independently.
        </p>
      </div>

      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}

      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={submitting}
          className="rounded-pill bg-charcoal px-3 py-1 text-xs font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50"
          aria-label="Issue API key"
        >
          {submitting ? 'Issuing…' : 'Issue key'}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          className="text-xs font-mono text-charcoal-soft hover:text-charcoal"
          aria-label="Cancel issue form"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

// ── Plaintext reveal panel ────────────────────────────────────────────────────

interface PlaintextPanelProps {
  issued: ApiKey;
  apiUrl: string;
  onDismiss: () => void;
}

function PlaintextPanel({ issued, apiUrl, onDismiss }: PlaintextPanelProps) {
  const [copied, setCopied] = useState(false);
  const plaintext = issued.plaintext ?? '';
  const snippet = buildIngestSnippet(plaintext, apiUrl);

  async function handleCopy() {
    await navigator.clipboard.writeText(plaintext);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      className="rounded-card border-[1.5px] border-orange bg-orange/5 p-4 space-y-3"
      role="alert"
      aria-label="New API key created"
    >
      <p className="text-[13px] font-medium text-charcoal">
        Copy your key now — it will not be shown again.
      </p>

      <div className="flex items-center gap-2">
        <code className="flex-1 font-mono text-[13px] bg-cream-warm border-[1.5px] border-charcoal rounded-card px-3 py-1.5 truncate">
          {plaintext}
        </code>
        <button
          type="button"
          onClick={() => {
            void handleCopy();
          }}
          className="shrink-0 rounded-pill bg-charcoal px-2.5 py-1 text-xs font-medium font-sans text-cream hover:bg-charcoal/80"
          aria-label="Copy API key to clipboard"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>

      <details className="text-[12px]">
        <summary className="font-mono text-charcoal-soft uppercase tracking-[0.1em] cursor-pointer hover:text-charcoal">
          Sample curl request
        </summary>
        <pre className="mt-2 overflow-x-auto bg-cream-warm border-[1.5px] border-line rounded-card p-3 text-[11px] font-mono whitespace-pre">
          {snippet}
        </pre>
      </details>

      <button
        type="button"
        onClick={onDismiss}
        className="text-xs font-mono text-charcoal-soft hover:text-charcoal"
        aria-label="Dismiss new key panel"
      >
        Dismiss
      </button>
    </div>
  );
}

// ── Key row ───────────────────────────────────────────────────────────────────

interface KeyRowProps {
  apiKey: ApiKeyListItem;
  projectId: string;
  onRevoked: (id: string) => void;
}

function KeyRow({ apiKey, projectId, onRevoked }: KeyRowProps) {
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRevoke() {
    if (
      !window.confirm(
        `Revoke "${apiKey.name}"? Any backend still using this key will start receiving 401 errors. This cannot be undone.`,
      )
    ) {
      return;
    }
    setError(null);
    setRevoking(true);
    try {
      await revokeApiKey(projectId, apiKey.id);
      onRevoked(apiKey.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key');
      setRevoking(false);
    }
  }

  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-4 min-w-0">
        <p className="font-medium text-[13px] text-charcoal truncate" title={apiKey.name}>
          {apiKey.name}
        </p>
        <p className="font-mono text-[11px] text-charcoal-soft">···{apiKey.last4}</p>
      </div>
      <div className="col-span-3">
        <p className="text-[12px] text-charcoal-soft font-mono">{relativeTime(apiKey.createdAt)}</p>
      </div>
      <div className="col-span-3">
        <p className="text-[12px] text-charcoal-soft font-mono">
          {apiKey.lastUsedAt ? relativeTime(apiKey.lastUsedAt) : 'Never'}
        </p>
      </div>
      <div className="col-span-2 flex items-center justify-end">
        {apiKey.status === 'revoked' ? (
          <Pill variant="skipped" className="text-[10px]">
            Revoked
          </Pill>
        ) : (
          <button
            type="button"
            onClick={() => {
              void handleRevoke();
            }}
            disabled={revoking}
            className="text-xs font-mono text-rust hover:opacity-70 disabled:opacity-50"
            aria-label={`Revoke ${apiKey.name}`}
          >
            {revoking ? 'Revoking…' : 'Revoke'}
          </button>
        )}
      </div>
      {error && (
        <p className="col-span-12 text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

export function ApiKeysSection({ projectId }: { projectId: string }) {
  const [keys, setKeys] = useState<ApiKeyListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newlyIssued, setNewlyIssued] = useState<ApiKey | null>(null);

  const apiUrl = (import.meta.env as Record<string, string | undefined>).VITE_API_URL ?? '';

  useEffect(() => {
    let cancelled = false;
    void listApiKeys(projectId)
      .then((rows) => {
        if (!cancelled) setKeys(rows.filter((k) => k.keyType === 'ingest'));
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Failed to load API keys');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function handleIssued(issued: ApiKey) {
    setNewlyIssued(issued);
    setKeys((prev) => [
      {
        id: issued.id,
        name: issued.name,
        last4: issued.last4,
        keyType: 'ingest',
        scopes: ['ingest:write'],
        status: 'active',
        lastUsedAt: null,
        createdAt: issued.createdAt,
        revokedAt: null,
      },
      ...prev,
    ]);
  }

  function handleRevoked(id: string) {
    setKeys((prev) =>
      prev.map((k) =>
        k.id === id ? { ...k, status: 'revoked', revokedAt: new Date().toISOString() } : k,
      ),
    );
  }

  const activeKeys = keys.filter((k) => k.status === 'active');

  return (
    <Card variant="paper" className="p-8 lg:p-10 space-y-7">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          API keys
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          Ingest API keys
        </h2>
        <p className="text-[13px] text-charcoal-soft leading-[1.55]">
          Used by your backend to call <code className="font-mono">/v1/users</code> and{' '}
          <code className="font-mono">/v1/events</code>. To rotate, issue a new key, deploy it, then
          revoke the old one.
        </p>
      </div>

      {newlyIssued && (
        <PlaintextPanel
          issued={newlyIssued}
          apiUrl={apiUrl}
          onDismiss={() => setNewlyIssued(null)}
        />
      )}

      {loading && <p className="text-sm text-charcoal-soft font-mono">Loading API keys…</p>}
      {loadError && (
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      )}

      {!loading && !loadError && (
        <>
          <div className="border-[1.5px] border-line rounded-card overflow-hidden">
            <div className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
              <div className="col-span-4">Name</div>
              <div className="col-span-3">Created</div>
              <div className="col-span-3">Last used</div>
              <div className="col-span-2 text-right" />
            </div>
            {activeKeys.length === 0 && keys.length === 0 ? (
              <p className="px-5 py-3 text-sm text-charcoal-soft">
                No API keys yet. Issue one below.
              </p>
            ) : (
              keys.map((k) => (
                <KeyRow key={k.id} apiKey={k} projectId={projectId} onRevoked={handleRevoked} />
              ))
            )}
          </div>

          <IssueForm projectId={projectId} onIssued={handleIssued} />
        </>
      )}
    </Card>
  );
}
