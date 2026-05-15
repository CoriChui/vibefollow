/**
 * Read-only SDK Quickstart widget.
 *
 *  1. Install — three tabs (npm / pnpm / yarn). Default tab is `npm`.
 *  2. Identify users — a 5-line snippet using `process.env.VIBEFOLLOW_API_KEY`
 *     with a hint comment pointing at the selected key's last4.
 *
 * The key picker is purely cosmetic — the snippet always reads the secret
 * from the environment variable. We only use the picker to embed a
 * `// sk_live_…<last4>` comment so the founder can map the snippet back to
 * the key they just created.
 *
 * If `keys.length === 0`, the panel renders an empty-state pointing the
 * founder back at the API keys panel above.
 */
import { useMemo, useState } from 'react';
import { Eyebrow } from '@/components/ui/eyebrow';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { type ApiKeyListItem } from '@/lib/api-keys-client';

const PACKAGE_NAME = '@vibefollow/sdk';
const SDK_README_URL = 'https://www.npmjs.com/package/@vibefollow/sdk';

type PackageManager = 'npm' | 'pnpm' | 'yarn';

const INSTALL_COMMANDS: Record<PackageManager, string> = {
  npm: `npm install ${PACKAGE_NAME}`,
  pnpm: `pnpm add ${PACKAGE_NAME}`,
  yarn: `yarn add ${PACKAGE_NAME}`,
};

const TABS: { value: PackageManager; label: string }[] = [
  { value: 'npm', label: 'npm' },
  { value: 'pnpm', label: 'pnpm' },
  { value: 'yarn', label: 'yarn' },
];

function buildInitSnippet(key?: ApiKeyListItem): string {
  const hint = key ? `   // sk_live_…${key.last4}` : '';
  return [
    `import { VibeFollow } from '${PACKAGE_NAME}';`,
    '',
    'const vf = new VibeFollow({',
    `  apiKey: process.env.VIBEFOLLOW_API_KEY!,${hint}`,
    '});',
    '',
    "await vf.users.identify('usr_42', { email: 'jane@acme.io' });",
    "await vf.users.signedUp('usr_42', { plan: 'pro' });",
  ].join('\n');
}

interface SdkQuickstartPanelProps {
  keys: ApiKeyListItem[];
  loading: boolean;
}

export function SdkQuickstartPanel({ keys, loading }: SdkQuickstartPanelProps) {
  const [pm, setPm] = useState<PackageManager>('npm');
  // Default the picker to the first active key (founder just created it in
  // most cases) so the snippet has a useful hint on first paint.
  const activeKeys = useMemo(() => keys.filter((k) => k.status === 'active'), [keys]);
  const [selectedKeyId, setSelectedKeyId] = useState<string | null>(null);

  const effectiveKeyId =
    selectedKeyId && activeKeys.find((k) => k.id === selectedKeyId)
      ? selectedKeyId
      : (activeKeys[0]?.id ?? null);
  const effectiveKey = activeKeys.find((k) => k.id === effectiveKeyId) ?? undefined;

  const installCmd = INSTALL_COMMANDS[pm];
  const initSnippet = buildInitSnippet(effectiveKey);

  if (loading) {
    return (
      <PanelShell>
        <Skeleton className="h-[14px] w-40" />
        <Skeleton className="h-9 w-full" />
        <Skeleton className="h-[14px] w-32" />
        <Skeleton className="h-[140px] w-full" />
      </PanelShell>
    );
  }

  return (
    <PanelShell>
      {/* Step 1 — install */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-charcoal-soft">
            1
          </span>
          <h4 className="font-serif font-bold text-[15px] text-charcoal">Install</h4>
        </div>
        <div className="flex items-center gap-2">
          {TABS.map((t) => (
            <button
              key={t.value}
              type="button"
              onClick={() => setPm(t.value)}
              className={
                pm === t.value
                  ? 'rounded-pill border-[1.5px] border-charcoal bg-charcoal px-3 py-1 text-[11px] font-mono uppercase tracking-[0.12em] text-cream'
                  : 'rounded-pill border-[1.5px] border-line bg-paper px-3 py-1 text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:border-charcoal hover:text-charcoal'
              }
              aria-label={`Show ${t.label} install command`}
              aria-pressed={pm === t.value}
            >
              {t.label}
            </button>
          ))}
        </div>
        <CodeBlock label="Install command" content={installCmd} oneLine />
      </div>

      {/* Step 2 — identify */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-charcoal-soft">
            2
          </span>
          <h4 className="font-serif font-bold text-[15px] text-charcoal">
            Identify users and track events
          </h4>
        </div>

        {activeKeys.length === 0 ? (
          <p className="text-[13px] text-charcoal-soft italic">
            Create a key first to see your install snippet.
          </p>
        ) : (
          <>
            <div className="flex items-center gap-3">
              <label
                htmlFor="dev-sdk-key-picker"
                className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft"
              >
                Use this key
              </label>
              <Select
                value={effectiveKeyId ?? undefined}
                onValueChange={(v) => setSelectedKeyId(v)}
              >
                <SelectTrigger
                  id="dev-sdk-key-picker"
                  className="h-8 w-[220px]"
                  aria-label="Select API key for snippet"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {activeKeys.map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.name} (···{k.last4})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <CodeBlock label="SDK init snippet" content={initSnippet} />

            <div className="flex items-center gap-3 pt-1">
              <a
                href={SDK_README_URL}
                target="_blank"
                rel="noreferrer"
                className="text-[11px] font-mono text-teal-deep hover:opacity-70"
                aria-label="View full SDK README"
              >
                View full SDK README →
              </a>
            </div>
          </>
        )}
      </div>
    </PanelShell>
  );
}

// ── Local helpers ────────────────────────────────────────────────────────────

function PanelShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          SDK quickstart
        </Eyebrow>
        <h3 className="font-serif font-bold text-[18px] text-charcoal [font-variation-settings:'opsz'_18,'SOFT'_50]">
          Wire up the SDK
        </h3>
        <p className="text-[12px] text-charcoal-soft">
          Install the package, then identify users and send events from your backend.
        </p>
      </div>
      {children}
    </div>
  );
}

interface CodeBlockProps {
  label: string;
  content: string;
  oneLine?: boolean;
}

function CodeBlock({ label, content, oneLine }: CodeBlockProps) {
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState<string | null>(null);

  async function handleCopy() {
    setCopyError(null);
    try {
      await navigator.clipboard.writeText(content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      setCopyError(err instanceof Error ? err.message : 'Could not copy');
    }
  }

  return (
    <div className="relative">
      <pre
        className={
          oneLine
            ? 'bg-cream-warm border-[1.5px] border-line rounded-card px-3 py-2 text-[12px] font-mono whitespace-pre overflow-x-auto'
            : 'bg-cream-warm border-[1.5px] border-line rounded-card px-3 py-3 text-[12px] font-mono whitespace-pre overflow-x-auto leading-[1.6]'
        }
        aria-label={label}
      >
        {content}
      </pre>
      <button
        type="button"
        onClick={() => {
          void handleCopy();
        }}
        className="absolute top-2 right-2 rounded-pill bg-paper border-[1.5px] border-charcoal px-2.5 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em] text-charcoal hover:bg-charcoal hover:text-cream"
        aria-label={`Copy ${label}`}
      >
        {copied ? 'Copied' : 'Copy'}
      </button>
      {copyError && (
        <p className="mt-1 text-xs text-rust" role="alert">
          {copyError}
        </p>
      )}
    </div>
  );
}
