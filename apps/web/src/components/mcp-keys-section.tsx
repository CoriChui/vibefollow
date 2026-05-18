import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Pill } from '@/components/ui/badge';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Checkbox } from '@/components/ui/checkbox';
import { Button } from '@/components/ui/button';
import { DataCard } from '@/components/mobile/data-card';
import { useIsBelow } from '@/lib/viewport';
import { listMcpKeys, issueMcpKey, revokeMcpKey, type McpKey, type IssuedMcpKey } from '@/lib/api';

const ALL_SCOPES = [
  { value: 'drafts:read', label: 'Drafts (read)' },
  { value: 'users:read', label: 'Users (read)' },
  { value: 'metrics:read', label: 'Metrics (read)' },
  { value: 'kb:read', label: 'Knowledge base (read)' },
  { value: 'users:read:pii', label: 'Users (PII — emails, names)', isPii: true },
] as const;

const DEFAULT_SCOPES = ['drafts:read', 'users:read', 'metrics:read', 'kb:read'];

function relativeTime(iso: string): string {
  const dt = DateTime.fromISO(iso);
  if (!dt.isValid) return iso;
  return dt.toRelative() ?? iso;
}

function buildMcpClientSnippet(plaintext: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        'ai-followups': {
          command: 'node',
          args: ['/path/to/services/mcp/dist/cli.js'],
          env: {
            AF_MCP_KEY: plaintext,
            AF_API_BASE_URL: 'http://localhost:54676/api',
          },
        },
      },
    },
    null,
    2,
  );
}

// ── Issue form ────────────────────────────────────────────────────────────────

interface IssueFormProps {
  projectId: string;
  onIssued: (issued: IssuedMcpKey) => void;
}

function IssueForm({ projectId, onIssued }: IssueFormProps) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [selectedScopes, setSelectedScopes] = useState<string[]>(DEFAULT_SCOPES);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggleScope(scope: string) {
    setSelectedScopes((prev) =>
      prev.includes(scope) ? prev.filter((s) => s !== scope) : [...prev, scope],
    );
  }

  function reset() {
    setName('');
    setSelectedScopes(DEFAULT_SCOPES);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Key name is required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const issued = await issueMcpKey(projectId, { name: trimmedName, scopes: selectedScopes });
      onIssued(issued);
      reset();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to issue MCP key');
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
        aria-label="Issue a new MCP key"
      >
        + Issue MCP key
      </button>
    );
  }

  const hasPii = selectedScopes.includes('users:read:pii');

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      className="rounded-card border-[1.5px] border-teal/40 bg-teal/5 p-4 space-y-4"
      aria-label="Issue MCP key form"
    >
      <div>
        <Label
          htmlFor="mcp-key-name"
          className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
        >
          Key name
        </Label>
        <Input
          id="mcp-key-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="My MCP client"
          className="mt-1 h-8 font-mono text-sm"
          aria-label="MCP key name"
        />
      </div>

      <fieldset>
        <legend className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft mb-2">
          Scopes
        </legend>
        <div className="space-y-2">
          {ALL_SCOPES.map((scope) => (
            <label
              key={scope.value}
              className="flex items-center gap-2 text-sm text-charcoal cursor-pointer"
              aria-label={`Scope ${scope.value}`}
            >
              <Checkbox
                checked={selectedScopes.includes(scope.value)}
                onCheckedChange={() => toggleScope(scope.value)}
                aria-label={scope.label}
              />
              {scope.label}
            </label>
          ))}
        </div>
        {hasPii && (
          <p className="mt-2 text-[12px] text-rust" role="alert">
            Warning: <code>users:read:pii</code> grants access to raw email addresses and personal
            traits. Only enable if your MCP workflow requires it.
          </p>
        )}
      </fieldset>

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
          aria-label="Issue MCP key"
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
  issued: IssuedMcpKey;
  onDismiss: () => void;
}

function PlaintextPanel({ issued, onDismiss }: PlaintextPanelProps) {
  const [copied, setCopied] = useState(false);
  const snippet = buildMcpClientSnippet(issued.plaintext);

  async function handleCopy() {
    await navigator.clipboard.writeText(issued.plaintext);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div
      className="rounded-card border-[1.5px] border-orange bg-orange/5 p-4 space-y-3"
      role="alert"
      aria-label="New MCP key created"
    >
      <p className="text-[13px] font-medium text-charcoal">
        Copy your key now — it will not be shown again.
      </p>

      <div className="flex items-center gap-2">
        <code className="flex-1 font-mono text-[13px] bg-cream-warm border-[1.5px] border-charcoal rounded-card px-3 py-1.5 truncate">
          {issued.plaintext}
        </code>
        <button
          type="button"
          onClick={() => {
            void handleCopy();
          }}
          className="shrink-0 rounded-pill bg-charcoal px-2.5 py-1 text-xs font-medium font-sans text-cream hover:bg-charcoal/80"
          aria-label="Copy MCP key to clipboard"
        >
          {copied ? 'Copied!' : 'Copy'}
        </button>
      </div>

      <details className="text-[12px]">
        <summary className="font-mono text-charcoal-soft uppercase tracking-[0.1em] cursor-pointer hover:text-charcoal">
          MCP client config snippet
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

// ── Keys list ─────────────────────────────────────────────────────────────────

interface KeyRowProps {
  mcpKey: McpKey;
  projectId: string;
  onRevoked: (id: string) => void;
}

// Mobile (<md) DataCard variant of the MCP key row.
function KeyCard({ mcpKey, projectId, onRevoked }: KeyRowProps) {
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isRevoked = mcpKey.status === 'revoked';

  async function handleRevoke() {
    if (!window.confirm(`Revoke "${mcpKey.name}"? This cannot be undone.`)) return;
    setError(null);
    setRevoking(true);
    try {
      await revokeMcpKey(projectId, mcpKey.id);
      onRevoked(mcpKey.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key');
      setRevoking(false);
    }
  }

  return (
    <DataCard>
      <DataCard.Primary>{mcpKey.name}</DataCard.Primary>
      <DataCard.Secondary>
        <span className="font-mono text-[12px] text-charcoal-soft">···{mcpKey.last4}</span>
      </DataCard.Secondary>
      <div className="flex flex-wrap gap-1 mt-1.5">
        {mcpKey.scopes.map((scope) => (
          <Pill key={scope} variant="skipped" className="text-[10px]">
            {scope}
          </Pill>
        ))}
      </div>
      <div className="font-mono text-[11px] uppercase tracking-[0.12em] text-charcoal-soft mt-1">
        Last used {mcpKey.lastUsedAt ? relativeTime(mcpKey.lastUsedAt) : 'never'}
      </div>
      {error && (
        <p className="text-xs text-rust mt-1" role="alert">
          {error}
        </p>
      )}
      <DataCard.Actions>
        <Button
          type="button"
          variant="ghost"
          size="touch"
          onClick={() => {
            void handleRevoke();
          }}
          disabled={revoking || isRevoked}
          className="text-rust font-mono text-[11px] uppercase tracking-[0.12em]"
          aria-label={`Revoke ${mcpKey.name}`}
        >
          {revoking ? 'Revoking…' : isRevoked ? 'Revoked' : 'Revoke'}
        </Button>
      </DataCard.Actions>
    </DataCard>
  );
}

function KeyRow({ mcpKey, projectId, onRevoked }: KeyRowProps) {
  const [revoking, setRevoking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleRevoke() {
    if (!window.confirm(`Revoke "${mcpKey.name}"? This cannot be undone.`)) return;
    setError(null);
    setRevoking(true);
    try {
      await revokeMcpKey(projectId, mcpKey.id);
      onRevoked(mcpKey.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke key');
      setRevoking(false);
    }
  }

  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-3 min-w-0">
        <p className="font-medium text-[13px] text-charcoal truncate" title={mcpKey.name}>
          {mcpKey.name}
        </p>
        <p className="font-mono text-[11px] text-charcoal-soft">···{mcpKey.last4}</p>
      </div>
      <div className="col-span-5 flex flex-wrap gap-1">
        {mcpKey.scopes.map((scope) => (
          <Pill key={scope} variant="skipped" className="text-[10px]">
            {scope}
          </Pill>
        ))}
      </div>
      <div className="col-span-2">
        <p className="text-[12px] text-charcoal-soft font-mono">
          {mcpKey.lastUsedAt ? relativeTime(mcpKey.lastUsedAt) : 'Never'}
        </p>
      </div>
      <div className="col-span-2 flex items-center justify-end">
        <button
          type="button"
          onClick={() => {
            void handleRevoke();
          }}
          disabled={revoking || mcpKey.status === 'revoked'}
          className="text-xs font-mono text-rust hover:opacity-70 disabled:opacity-50"
          aria-label={`Revoke ${mcpKey.name}`}
        >
          {revoking ? 'Revoking…' : mcpKey.status === 'revoked' ? 'Revoked' : 'Revoke'}
        </button>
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

export function McpKeysSection({ projectId }: { projectId: string }) {
  const isMobile = useIsBelow('md');
  const [keys, setKeys] = useState<McpKey[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [newlyIssued, setNewlyIssued] = useState<IssuedMcpKey | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listMcpKeys(projectId)
      .then(({ keys: loaded }) => {
        if (!cancelled) setKeys(loaded);
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Failed to load MCP keys');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function handleIssued(issued: IssuedMcpKey) {
    setNewlyIssued(issued);
    // Optimistically add to list (without plaintext — server never returns it on list)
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
  }

  function handleRevoked(id: string) {
    setKeys((prev) => prev.filter((k) => k.id !== id));
  }

  return (
    <Card variant="paper" className="p-4 md:p-8 space-y-7">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          MCP keys
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          MCP keys
        </h2>
        <p className="text-[13px] text-charcoal-soft leading-[1.55]">
          Issue keys to connect an MCP client to this project. Each key is scoped to a single
          project and cannot be used across projects.
        </p>
      </div>

      {newlyIssued && (
        <PlaintextPanel issued={newlyIssued} onDismiss={() => setNewlyIssued(null)} />
      )}

      {loading && <p className="text-sm text-charcoal-soft font-mono">Loading MCP keys…</p>}
      {loadError && (
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      )}

      {!loading && !loadError && (
        <>
          {isMobile ? (
            keys.length === 0 ? (
              <p className="text-sm text-charcoal-soft">No MCP keys yet. Issue one below.</p>
            ) : (
              <ul className="space-y-3" aria-label="MCP keys">
                {keys.map((k) => (
                  <li key={k.id}>
                    <KeyCard mcpKey={k} projectId={projectId} onRevoked={handleRevoked} />
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div className="border-[1.5px] border-line rounded-card overflow-hidden">
              <div className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
                <div className="col-span-3">Name</div>
                <div className="col-span-5">Scopes</div>
                <div className="col-span-2">Last used</div>
                <div className="col-span-2 text-right" />
              </div>
              {keys.length === 0 ? (
                <p className="px-5 py-3 text-sm text-charcoal-soft">
                  No MCP keys yet. Issue one below.
                </p>
              ) : (
                keys.map((k) => (
                  <KeyRow key={k.id} mcpKey={k} projectId={projectId} onRevoked={handleRevoked} />
                ))
              )}
            </div>
          )}

          <IssueForm projectId={projectId} onIssued={handleIssued} />
        </>
      )}
    </Card>
  );
}
