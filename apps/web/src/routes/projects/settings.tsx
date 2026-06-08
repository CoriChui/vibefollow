// Settings route — mid-century redesign.
// ALL existing forms, form fields, queries, mutations, and data-hooks are
// byte-identical to the previous implementation; only styling has changed.
import { useEffect, useRef, useState } from 'react';
import { DateTime } from 'luxon';
import { useChatContext } from '@/lib/chat-context';
import {
  getSettings,
  updateSettings,
  uploadAvatar,
  removeAvatar,
  getAvatarUrl,
  type ProjectSettings,
  type FrequencyPreset,
} from '@/lib/settings-client';
import {
  get as getEmailDomain,
  recheck as recheckEmailDomain,
  type EmailDomain,
} from '@/lib/email-domain-client';
import { ScreenDomain } from '@/components/onboarding/screen-domain';
import {
  listKeyActions,
  createKeyAction,
  updateKeyAction,
  deleteKeyAction,
  type KeyAction,
} from '@/lib/onboarding-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill } from '@/components/ui/badge';
import { DnsRow } from '@/components/ui/dns-row';
import { SectionHead } from '@/components/ui/section-head';
import { Checkbox } from '@/components/ui/checkbox';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { DocumentUpload } from '@/components/knowledge-base/document-upload';
import { ExtractionReview } from '@/components/knowledge-base/extraction-review';
import type { ExtractionResult, CommitResult } from '@/lib/kb-upload-client';
import { McpKeysSection } from '@/components/mcp-keys-section';
import { DevelopersSection } from '@/components/settings/developers-section';
import { EmailFooterSection } from '@/components/settings/email-footer-section';
import { AssistantNameSection } from '@/components/settings/assistant-name-section';
import { Tabs, type TabDef } from '@/components/ui/tabs';
import { McpActivityTimeline } from '@/components/mcp-activity-timeline';
import { BrandProfileSection } from '@/components/brand-profile/brand-profile-section';
import { VoiceFineTuneSection } from '@/components/settings/voice-fine-tune-section';
import { MemorySection } from '@/components/settings/memory-section';
import { TemplatesGrid } from '@/components/templates/TemplatesGrid';
import { TriggerRulesSection } from '@/components/trigger-rules-section';
import { Skeleton } from '@/components/ui/skeleton';
import { DnsRecordCard } from '@/components/mobile/dns-record-card';
import { useIsBelow } from '@/lib/viewport';

// Mirror of EVENT_NAME_REGEX in services/api
const EVENT_NAME_REGEX = /^[a-z][a-z0-9_]{1,79}$/;

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const FREQUENCY_PRESETS: { value: FrequencyPreset; label: string; description: string }[] = [
  {
    value: 'conservative',
    label: 'Conservative',
    description: 'Fewer emails, lower risk of unsubscribes',
  },
  { value: 'balanced', label: 'Balanced', description: 'Default cadence for most SaaS products' },
  {
    value: 'aggressive',
    label: 'Aggressive',
    description: 'More frequent follow-ups, higher engagement',
  },
];

interface FormState {
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  replyTo: string;
  voiceInstructions: string;
  fromLocalPart: string;
}

function settingsToForm(s: ProjectSettings): FormState {
  return {
    frequencyPreset: s.frequencyPreset,
    deadlineHours: s.deadlineHours,
    quietHoursStart: s.quietHoursStart,
    quietHoursEnd: s.quietHoursEnd,
    autoSendEnabled: s.autoSendEnabled,
    replyTo: s.replyTo ?? '',
    voiceInstructions: s.voiceInstructions ?? '',
    fromLocalPart: s.fromLocalPart ?? 'hello',
  };
}

// ─── Per-section save hook ────────────────────────────────────────────────────

function useSectionSave<T>(initial: T, patch: (v: T) => Promise<void>) {
  const [value, setValue] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Re-sync when loaded settings refresh; intentionally re-syncs on initial
  // change, which would discard in-progress edits (loadedForm is set once).
  useEffect(() => setValue(initial), [initial]);
  // Timer ref prevents set-state-after-unmount if the component unmounts
  // within the 2500 ms "Saved" window.
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );
  const dirty = !Object.is(value, initial);
  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      await patch(value);
      setSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaved(false), 2500);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setSaving(false);
    }
  };
  return { value, setValue, dirty, saving, saved, error, save };
}

// ─── Section wrapper ──────────────────────────────────────────────────────────

export function SettingsSection({
  eyebrow,
  title,
  description,
  children,
  onSave,
  saving = false,
  dirty,
  saved = false,
  error = null,
  saveLabel = 'Save',
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
  /** When provided, renders the canonical per-section save footer. */
  onSave?: () => void;
  saving?: boolean;
  /** Save is disabled when explicitly false (nothing changed). */
  dirty?: boolean;
  saved?: boolean;
  error?: string | null;
  saveLabel?: string;
}) {
  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          {eyebrow}
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          {title}
        </h2>
        {description && (
          <p className="text-[13px] text-charcoal-soft leading-[1.55]">{description}</p>
        )}
      </div>
      {children}
      {onSave && (
        <div className="flex items-center justify-end gap-3 border-t border-line pt-4">
          {error ? (
            <p className="text-[13px] font-mono text-rust mr-auto" role="alert">
              {error}
            </p>
          ) : saved ? (
            <p className="text-[13px] font-mono text-teal-deep mr-auto">Saved</p>
          ) : null}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={saving || dirty === false}
            onClick={onSave}
          >
            {saving ? 'Saving…' : saveLabel}
          </Button>
        </div>
      )}
    </Card>
  );
}

// ─── Sending Domain section ───────────────────────────────────────────────────

const SETTINGS_DOMAIN_POLL_MS = 30_000;

// ─── Avatar section ──────────────────────────────────────────────────────────
// Upload, preview, and remove the project's email-footer avatar. The component
// owns its own loading + error state so the parent's save flow stays simple.

function AvatarSection({
  projectId,
  hasAvatar,
  avatarUpdatedAt,
  onChange,
}: {
  projectId: string;
  hasAvatar: boolean;
  avatarUpdatedAt: string | null;
  onChange: (next: ProjectSettings) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const previewUrl = hasAvatar ? getAvatarUrl(projectId, avatarUpdatedAt) : null;

  async function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = ''; // reset so the same file can be re-picked after a remove
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      await uploadAvatar(projectId, file);
      const fresh = await getSettings(projectId);
      onChange(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }

  async function handleRemove() {
    setError(null);
    setUploading(true);
    try {
      await removeAvatar(projectId);
      const fresh = await getSettings(projectId);
      onChange(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Remove failed');
    } finally {
      setUploading(false);
    }
  }

  return (
    <SettingsSection
      eyebrow="Avatar"
      title="Sender avatar"
      description="A small circular image (200×200) shown in the email footer. PNG, JPEG, WebP, AVIF, or GIF up to 5 MB. Omitted from emails when not set."
    >
      <div className="flex items-center gap-4">
        {/* The circle IS the upload control. Clicking it opens the file picker.
            Hover overlay shows "Upload" / "Replace" intent for screen-reader + sighted users. */}
        <Label
          htmlFor="avatar-upload"
          className={`group relative block h-16 w-16 rounded-full border-[1.5px] border-charcoal overflow-hidden bg-cream cursor-pointer transition-colors ${
            uploading ? 'opacity-60 pointer-events-none' : 'hover:border-mustard'
          }`}
          aria-label={hasAvatar ? 'Replace avatar' : 'Upload avatar'}
        >
          {previewUrl ? (
            <img src={previewUrl} alt="Project avatar" className="h-full w-full object-cover" />
          ) : (
            <span className="absolute inset-0 grid place-items-center font-mono text-[10px] uppercase tracking-[0.1em] text-charcoal-soft">
              none
            </span>
          )}
          {/* Hover label — appears over the circle to telegraph the click affordance. */}
          <span
            className="absolute inset-0 grid place-items-center font-mono text-[10px] uppercase tracking-[0.1em] text-cream bg-charcoal/70 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity"
            aria-hidden="true"
          >
            {uploading ? '…' : hasAvatar ? 'Replace' : 'Upload'}
          </span>
          {}
          <input
            id="avatar-upload"
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif,image/avif"
            onChange={handleFile}
            disabled={uploading}
            className="sr-only"
          />
        </Label>

        <div className="flex flex-col gap-1.5">
          {hasAvatar && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => void handleRemove()}
              disabled={uploading}
              aria-label="Remove avatar"
            >
              Remove
            </Button>
          )}
          {error && (
            <p className="text-[11px] font-mono text-rust" role="alert">
              {error}
            </p>
          )}
        </div>
      </div>
    </SettingsSection>
  );
}

function SendingDomainSection({ projectId }: { projectId: string }) {
  const isMobile = useIsBelow('md');
  const [domain, setDomain] = useState<EmailDomain | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDmarc, setShowDmarc] = useState(false);
  const [rechecking, setRechecking] = useState(false);

  // Founder-triggered recheck: enqueue an immediate Postmark verify, then
  // re-fetch the domain row a couple times to pick up the new state without
  // making the founder wait for the regular 30 s poll tick.
  async function handleRecheck() {
    setRechecking(true);
    setError(null);
    try {
      await recheckEmailDomain(projectId);
      // Tight polling burst — verify usually completes within 1–2 s of the
      // worker firing. Stop early if the domain becomes terminal.
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const fresh = await getEmailDomain(projectId);
        setDomain(fresh);
        if (fresh && (fresh.status === 'verified' || fresh.status === 'verification_failed')) break;
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to re-check DNS');
    } finally {
      setRechecking(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;

    function isTerminal(d: EmailDomain | null): boolean {
      return !!d && (d.status === 'verified' || d.status === 'verification_failed');
    }

    function fetchAndMaybeStop() {
      return getEmailDomain(projectId)
        .then((d) => {
          if (cancelled) return;
          setDomain(d);
          if (isTerminal(d) && intervalId) {
            clearInterval(intervalId);
            intervalId = null;
          }
        })
        .catch((err) => {
          if (cancelled) return;
          setError(err instanceof Error ? err.message : 'Failed to load domain');
        });
    }

    void fetchAndMaybeStop().finally(() => {
      if (!cancelled) setLoading(false);
    });

    intervalId = setInterval(() => {
      void fetchAndMaybeStop();
    }, SETTINGS_DOMAIN_POLL_MS);

    return () => {
      cancelled = true;
      if (intervalId) clearInterval(intervalId);
    };
  }, [projectId]);

  if (loading) {
    return (
      <SettingsSection eyebrow="Sending domain" title="…">
        {/* Skeleton-parity rule (founder feedback 2026-05-26):
            DNS column headers + the "Re-check DNS" button label are hard-coded
            copy; only the domain name and pill statuses are backend-derived. */}
        <div className="flex flex-wrap items-center gap-3">
          <Skeleton className="h-[22px] w-32 rounded-pill" />
          <Button variant="outline" size="sm" disabled aria-label="Re-check DNS">
            Re-check DNS
          </Button>
        </div>
        <div className="border-[1.5px] border-line rounded-card overflow-hidden">
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '80px 1fr 130px 110px' }}
          >
            <span>Type</span>
            <span>Hostname / Value</span>
            <span>Status</span>
            <span />
          </div>
          {Array.from({ length: 2 }).map((_, i) => (
            <div
              key={i}
              className="grid px-5 py-4 items-center border-b-[1.5px] border-line last:border-b-0"
              style={{ gridTemplateColumns: '80px 1fr 130px 110px' }}
            >
              <Skeleton className="h-5 w-12 rounded" />
              <div className="space-y-1.5">
                <Skeleton className="h-[14px] w-3/5" />
                <Skeleton className="h-[12px] w-4/5" />
              </div>
              <Skeleton className="h-[22px] w-20 rounded-pill" />
              <Skeleton className="h-7 w-16 rounded-pill" />
            </div>
          ))}
        </div>
      </SettingsSection>
    );
  }

  if (!domain) {
    // No domain registered yet — embed the self-serve registration form
    // (the same one the retired onboarding step-3 hosted). `embedded` suppresses
    // the wizard chrome; SettingsSection provides the single header.
    return (
      <SettingsSection
        eyebrow="Sending domain"
        title="No domain configured"
        description="Register the domain you'll send emails from. We'll generate the DNS records you need to add."
      >
        {/* Domain-only: Settings has its own Sender address + Reply-to address
            sections (the single source of truth), so this embed registers the
            domain alone — no duplicate prefix/reply-to inputs. */}
        <ScreenDomain
          projectId={projectId}
          embedded
          onSuccess={(d) => setDomain(d)}
          onAlreadyRegistered={() => {
            void getEmailDomain(projectId).then(setDomain);
          }}
        />
        {error && (
          <p className="text-xs text-rust" role="alert">
            {error}
          </p>
        )}
      </SettingsSection>
    );
  }

  const domainStatusVariant: 'approved' | 'pending' =
    domain.status === 'verified' ? 'approved' : 'pending';
  const domainStatusLabel =
    domain.status === 'verified'
      ? 'DKIM verified'
      : domain.status === 'verification_failed'
        ? 'Verification failed'
        : 'DKIM pending verification';

  const dkimStatus: 'verified' | 'pending' = domain.status === 'verified' ? 'verified' : 'pending';

  return (
    <SettingsSection eyebrow="Sending domain" title={domain.name}>
      {/* Status pill + re-check action */}
      <div className="flex flex-wrap items-center gap-3">
        {domain.transientSendActive && (
          <p className="text-[12px] text-charcoal-soft w-full">
            Trial subdomain active until DKIM verifies.
          </p>
        )}
        <Pill variant={domainStatusVariant}>{domainStatusLabel}</Pill>
        <Button
          variant="outline"
          size={isMobile ? 'touch' : 'sm'}
          onClick={() => {
            void handleRecheck();
          }}
          disabled={rechecking || domain.dkimVerified}
          aria-label="Trigger immediate DKIM re-check"
        >
          {rechecking ? 'Checking…' : 'Re-check DNS'}
        </Button>
      </div>

      {/* Hostname-paste hint — most DNS providers auto-append the parent
          domain, so showing the full FQDN here would lead to doubled-suffix
          mistakes (the .startclaw.ai.startclaw.ai trap). */}
      <p className="text-[11px] font-mono text-charcoal-soft leading-snug">
        Most DNS providers (Cloudflare, DigitalOcean, Namecheap, GoDaddy) add{' '}
        <span className="text-charcoal">.{domain.name}</span> automatically. Paste only the prefix
        shown to the left of the dot.
      </p>

      {isMobile ? (
        // Mobile: stack of DnsRecordCards. Each card has its own copy buttons
        // (44px touch targets, always visible — no hover affordance).
        <div className="space-y-3">
          <DnsRecordCard
            type="TXT"
            name={domain.dkimHost}
            parentDomain={domain.name}
            value={domain.dkimTextValue}
            status={dkimStatus}
          />
          <DnsRecordCard
            type="CNAME"
            name={domain.returnPathHost}
            parentDomain={domain.name}
            value={domain.returnPathCNAMEValue}
            status={dkimStatus}
          />
          <div>
            <button
              type="button"
              onClick={() => setShowDmarc((s) => !s)}
              className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal min-h-11 inline-flex items-center"
              aria-label={showDmarc ? 'Hide optional DMARC record' : 'Show optional DMARC record'}
              aria-expanded={showDmarc}
            >
              {showDmarc ? '▾' : '▸'} Optional: DMARC record (improves deliverability)
            </button>
            {showDmarc && (
              <div className="mt-3">
                <DnsRecordCard
                  type="TXT"
                  name="_dmarc"
                  parentDomain={domain.name}
                  value={domain.recommendedDmarcTxt}
                  status="pending"
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        // Desktop: original DNS table.
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '80px 1fr 130px 110px' }}
          >
            <span>Type</span>
            <span>Hostname / Value</span>
            <span>Status</span>
            <span />
          </div>

          <div className="border-b-[1.5px] border-line">
            <div className="px-5 pt-3 text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
              DKIM (TXT)
            </div>
            <DnsRow
              type="TXT"
              name={domain.dkimHost}
              parentDomain={domain.name}
              value={domain.dkimTextValue}
              status={dkimStatus}
            />
          </div>

          <DnsRow
            type="CNAME"
            name={domain.returnPathHost}
            parentDomain={domain.name}
            value={domain.returnPathCNAMEValue}
            status={dkimStatus}
          />

          <div className="px-5 py-3 border-t-[1.5px] border-line">
            <button
              type="button"
              onClick={() => setShowDmarc((s) => !s)}
              className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft hover:text-charcoal"
              aria-label={showDmarc ? 'Hide optional DMARC record' : 'Show optional DMARC record'}
              aria-expanded={showDmarc}
            >
              {showDmarc ? '▾' : '▸'} Optional: DMARC record (improves deliverability)
            </button>
            {showDmarc && (
              <div className="mt-3">
                <DnsRow
                  type="TXT"
                  name="_dmarc"
                  parentDomain={domain.name}
                  value={domain.recommendedDmarcTxt}
                  status="pending"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </SettingsSection>
  );
}

// ─── Key Actions section ──────────────────────────────────────────────────────

interface KeyActionRowProps {
  action: KeyAction;
  onUpdate: (updated: KeyAction) => void;
  onDelete: (id: string) => void;
}

function KeyActionRow({ action, onUpdate, onDelete }: KeyActionRowProps) {
  const [weight, setWeight] = useState(action.weight);
  const [isConversion, setIsConversion] = useState(action.isConversion);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const dirty = weight !== action.weight || isConversion !== action.isConversion;

  async function handleSave() {
    setError(null);
    setSaving(true);
    try {
      const updated = await updateKeyAction(action.projectId, action.id, {
        weight: Number(weight),
        isConversion,
      });
      onUpdate(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete "${action.name}"? This cannot be undone.`)) return;
    setError(null);
    setDeleting(true);
    try {
      await deleteKeyAction(action.projectId, action.id);
      onDelete(action.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete');
      setDeleting(false);
    }
  }

  // R36: a KeyAction is "Active" once the backend has fired at least one Event
  // matching one of its eventNames — that's what tells the founder their
  // integration is wired up. `lastSeenAt` is server-side aggregated max(
  // events.occurred_at) across the action's event names; null = never seen.
  const isActive = Boolean(action.lastSeenAt);
  const lastSeenLabel = action.lastSeenAt
    ? (DateTime.fromISO(action.lastSeenAt).toRelative() ?? action.lastSeenAt)
    : 'No events received yet';

  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-5 min-w-0 flex items-center gap-2">
        <span
          className={
            isActive
              ? 'shrink-0 rounded-pill bg-charcoal px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em] text-cream'
              : 'shrink-0 rounded-pill border-[1.5px] border-line px-2 py-0.5 text-[10px] font-mono uppercase tracking-[0.12em] text-charcoal-soft'
          }
          title={`Last event: ${lastSeenLabel}`}
          aria-label={
            isActive ? `Active, last seen ${lastSeenLabel}` : 'Inactive, no events received'
          }
        >
          {isActive ? 'Active' : 'Inactive'}
        </span>
        <p className="font-mono text-[13px] text-charcoal truncate" title={action.eventNames[0]}>
          {action.eventNames[0]}
        </p>
      </div>
      <div className="col-span-2">
        <Input
          type="number"
          inputMode="numeric"
          min={1}
          max={10}
          value={weight}
          onChange={(e) => setWeight(Number(e.target.value))}
          aria-label={`Weight for ${action.name}`}
          className="h-8 text-sm font-mono"
        />
      </div>
      <label className="col-span-2 flex items-center gap-1.5 text-xs text-charcoal-soft cursor-pointer">
        <Checkbox
          checked={isConversion}
          onCheckedChange={(v) => setIsConversion(v === true)}
          aria-label={`Mark ${action.name} as conversion event`}
        />
        Conversion
      </label>
      <div className="col-span-3 flex items-center justify-end gap-2">
        {dirty && (
          <button
            type="button"
            onClick={() => {
              void handleSave();
            }}
            disabled={saving}
            className="rounded-pill bg-charcoal px-2.5 py-1 text-xs font-medium font-sans text-cream hover:bg-charcoal/80 disabled:opacity-50"
            aria-label={`Save ${action.name}`}
          >
            {saving ? 'Saving…' : 'Save'}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            void handleDelete();
          }}
          disabled={deleting}
          className="text-xs font-mono text-rust hover:opacity-70 disabled:opacity-50"
          aria-label={`Delete ${action.name}`}
        >
          {deleting ? 'Deleting…' : 'Delete'}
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

interface AddKeyActionFormProps {
  projectId: string;
  onAdd: (created: KeyAction) => void;
}

function AddKeyActionForm({ projectId, onAdd }: AddKeyActionFormProps) {
  const [open, setOpen] = useState(false);
  const [eventName, setEventName] = useState('');
  const [weight, setWeight] = useState(1);
  const [isConversion, setIsConversion] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function reset() {
    setEventName('');
    setWeight(1);
    setIsConversion(false);
    setError(null);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const name = eventName.trim();
    if (!EVENT_NAME_REGEX.test(name)) {
      setError(
        `"${name}" is not a valid event name. Use lowercase snake_case (2-80 chars), start with a letter.`,
      );
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const created = await createKeyAction(projectId, {
        name,
        eventNames: [name],
        weight: Number(weight),
        isConversion,
      });
      onAdd(created);
      reset();
      setOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create key action');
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
        aria-label="Add a new key action"
      >
        + Add key action
      </button>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
      className="rounded-card border-[1.5px] border-teal/40 bg-teal/5 p-4 space-y-3"
      aria-label="Add key action form"
    >
      <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
        <div className="sm:col-span-5">
          <Label
            htmlFor="new-ka-event"
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          >
            Event name
          </Label>
          <Input
            id="new-ka-event"
            type="text"
            value={eventName}
            onChange={(e) => setEventName(e.target.value)}
            placeholder="first_booking_made"
            className="mt-1 h-8 font-mono text-sm"
          />
        </div>
        <div className="sm:col-span-2">
          <Label
            htmlFor="new-ka-weight"
            className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
          >
            Weight
          </Label>
          <Input
            id="new-ka-weight"
            type="number"
            inputMode="numeric"
            min={1}
            max={10}
            value={weight}
            onChange={(e) => setWeight(Number(e.target.value))}
            className="mt-1 h-8 text-sm font-mono"
          />
        </div>
        <label className="sm:col-span-3 flex items-center gap-1.5 mt-6 text-xs text-charcoal-soft cursor-pointer">
          <Checkbox
            id="new-ka-conversion"
            checked={isConversion}
            onCheckedChange={(v) => setIsConversion(v === true)}
          />
          Mark as conversion
        </label>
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
          aria-label="Save new key action"
        >
          {submitting ? 'Saving…' : 'Add'}
        </button>
        <button
          type="button"
          onClick={() => {
            reset();
            setOpen(false);
          }}
          className="text-xs font-mono text-charcoal-soft hover:text-charcoal"
          aria-label="Cancel adding key action"
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function KeyActionsSection({ projectId }: { projectId: string }) {
  const [actions, setActions] = useState<KeyAction[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listKeyActions(projectId)
      .then((rows) => {
        if (!cancelled) setActions(rows);
      })
      .catch((err) => {
        if (!cancelled)
          setLoadError(err instanceof Error ? err.message : 'Failed to load key actions');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  function handleRowUpdate(updated: KeyAction) {
    setActions((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
  }

  function handleRowDelete(id: string) {
    setActions((prev) => prev.filter((a) => a.id !== id));
  }

  function handleAdd(created: KeyAction) {
    setActions((prev) => [...prev, created]);
  }

  return (
    <SettingsSection
      eyebrow="Key actions"
      title="Key actions"
      description="Events that indicate user progress. Higher weight = more important. Mark conversion events to flip lifecycle stage from activated → converted."
    >
      <p className="text-[11px] font-mono text-charcoal-soft">
        Event names are read-only — they&apos;re the API contract with your backend. To rename,
        delete and re-add.
      </p>

      {loading && (
        <div
          className="border-[1.5px] border-line rounded-card overflow-hidden"
          aria-busy="true"
          aria-label="Loading key actions"
        >
          {/* Column headers render real text (founder feedback 2026-05-26). */}
          <div className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            <div className="col-span-5">Event name</div>
            <div className="col-span-2">Weight</div>
            <div className="col-span-2">Type</div>
            <div className="col-span-3 text-right" />
          </div>
          {Array.from({ length: 3 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-12 items-center gap-3 px-5 py-3 border-b-[1.5px] border-line last:border-b-0"
            >
              <div className="col-span-5">
                <Skeleton className="h-[14px] w-3/4" />
              </div>
              <div className="col-span-2">
                <Skeleton className="h-8 w-16" />
              </div>
              <div className="col-span-2">
                <Skeleton className="h-4 w-20" />
              </div>
              <div className="col-span-3 flex items-center justify-end gap-2">
                <Skeleton className="h-5 w-14" />
              </div>
            </div>
          ))}
        </div>
      )}
      {loadError && (
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      )}

      {!loading && !loadError && (
        <>
          <div className="border-[1.5px] border-line rounded-card overflow-hidden">
            <div className="grid grid-cols-12 gap-3 px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-line text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
              <div className="col-span-5">Event name</div>
              <div className="col-span-2">Weight</div>
              <div className="col-span-2">Type</div>
              <div className="col-span-3 text-right" />
            </div>
            {actions.length === 0 ? (
              <p className="px-5 py-3 text-sm text-charcoal-soft">No key actions yet.</p>
            ) : (
              actions.map((a) => (
                <KeyActionRow
                  key={a.id}
                  action={a}
                  onUpdate={handleRowUpdate}
                  onDelete={handleRowDelete}
                />
              ))
            )}
          </div>

          <AddKeyActionForm projectId={projectId} onAdd={handleAdd} />
        </>
      )}
    </SettingsSection>
  );
}

// ─── Knowledge Base section ───────────────────────────────────────────────────

interface KbUploadedFile {
  filename: string;
  chunksCreated: number;
  ingestedAt: string;
}

function KnowledgeBaseSection({ projectId }: { projectId: string }) {
  const [pendingExtraction, setPendingExtraction] = useState<ExtractionResult | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<KbUploadedFile[]>([]);

  function handleCommitted(result: CommitResult) {
    setUploadedFiles((prev) => [
      ...prev,
      {
        filename: result.filename,
        chunksCreated: result.chunksCreated,
        ingestedAt: new Date().toISOString(),
      },
    ]);
    setPendingExtraction(null);
  }

  return (
    <SettingsSection
      eyebrow="Knowledge base"
      title="Source documents"
      description="Upload PDFs, DOCX, TXT, or MD files. We'll extract the text and add selected sections to the knowledge base."
    >
      {pendingExtraction ? (
        <ExtractionReview
          extraction={pendingExtraction}
          projectId={projectId}
          onCommitted={handleCommitted}
          onCancel={() => setPendingExtraction(null)}
        />
      ) : (
        <DocumentUpload projectId={projectId} onExtracted={setPendingExtraction} />
      )}

      {uploadedFiles.length > 0 && (
        <ul className="space-y-2 pt-2">
          {uploadedFiles.map((f, i) => (
            <li key={i} className="flex items-center gap-2 text-sm">
              <span className="text-teal-deep">✓</span>
              <span className="font-medium text-charcoal">{f.filename}</span>
              <span className="text-charcoal-soft">·</span>
              <span className="font-mono text-[11px] text-charcoal-soft">
                {f.chunksCreated} chunks
              </span>
            </li>
          ))}
        </ul>
      )}

      <p className="text-[11px] font-mono text-charcoal-soft pt-2">
        Note: deleting documents from the KB requires a separate management step (coming soon).
      </p>
    </SettingsSection>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Mirrors the loaded settings layout: SectionHead, tab bar, and a stack of
// SettingsSection cards (Card variant="paper" p-6 lg:p-7 space-y-5) with
// eyebrow + title + form-row placeholders.

function SettingsCardSkeleton({
  eyebrow,
  title,
  description,
  rows = 2,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  rows?: number;
}) {
  return (
    <Card variant="paper" className="p-4 md:p-6 lg:p-7 space-y-5">
      <div className="space-y-1">
        <Eyebrow tone="rust" prefix="arrow">
          {eyebrow}
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          {title}
        </h2>
        {description && (
          <p className="text-[13px] text-charcoal-soft leading-[1.55]">{description}</p>
        )}
      </div>
      <div className="space-y-3">
        {Array.from({ length: rows }).map((_, i) => (
          <Skeleton key={i} className="h-9 w-full max-w-[320px]" />
        ))}
      </div>
    </Card>
  );
}

function SettingsSkeleton() {
  // Skeleton-parity rule (founder feedback 2026-05-26): SectionHead,
  // tab bar labels, and per-section eyebrows/titles render as real
  // text; only the form-field placeholders are skeletonised.
  return (
    <div
      className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6"
      aria-busy="true"
      aria-label="Loading settings"
    >
      <SectionHead
        eyebrow="Settings"
        heading={
          <>
            Configure your <em>project</em>
          </>
        }
        sub="Email sending, frequency, quiet hours, and domain verification."
        className="mb-2"
      />

      <div className="max-w-[960px] space-y-6">
        {/* Tab bar — render the real tab labels (no per-tab dynamic
            content). Renders as static text since the live Tabs
            component requires a children render-prop. */}
        <div
          className="flex gap-2 border-b-[1.5px] border-line"
          role="tablist"
          aria-label="Settings tabs"
        >
          {SETTINGS_TABS.map((tab, i) => (
            <span
              key={tab.value}
              className={[
                'px-3 py-2 text-[13px] font-medium font-sans',
                i === 0
                  ? 'text-charcoal border-b-[2px] border-charcoal -mb-[1.5px]'
                  : 'text-charcoal-soft',
              ].join(' ')}
            >
              {tab.label}
            </span>
          ))}
        </div>

        {/* Section cards — eyebrow + title render real, only field rows pulse. */}
        <SettingsCardSkeleton eyebrow="Sending" title="Auto-send" rows={1} />
        <SettingsCardSkeleton eyebrow="Frequency" title="Email frequency" rows={3} />
        <SettingsCardSkeleton eyebrow="Timing" title="Timing" rows={2} />
      </div>
    </div>
  );
}

// ─── Main Settings route ──────────────────────────────────────────────────────

export function Settings() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'settings' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);
  const [loadedForm, setLoadedForm] = useState<FormState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!projectId) {
      setLoadError('No active project selected. Go to Projects and select one.');
      return;
    }

    getSettings(projectId)
      .then((s) => {
        setSettings(s);
        setLoadedForm(settingsToForm(s));
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load settings');
      });
  }, [projectId]);

  // Per-section save hooks — each tracks its own slice of state.
  // Initial values start as defaults; they re-sync once loadedForm arrives.
  const autoSend = useSectionSave(loadedForm?.autoSendEnabled ?? true, async (v) => {
    if (!projectId) return;
    await updateSettings(projectId, { autoSendEnabled: v });
  });

  const frequency = useSectionSave(
    loadedForm?.frequencyPreset ?? ('balanced' as FrequencyPreset),
    async (v) => {
      if (!projectId) return;
      await updateSettings(projectId, { frequencyPreset: v });
    },
  );

  // Timing section — three primitive hooks + a manual joint save instead of
  // useSectionSave, because useSectionSave tracks a single primitive value and
  // an object initial would create a new reference on every render, causing
  // the re-sync effect to fire continuously.
  const deadlineHours = useSectionSave(loadedForm?.deadlineHours ?? 3, async () => {
    /* joint save below */
  });
  const quietHoursStart = useSectionSave(loadedForm?.quietHoursStart ?? 22, async () => {
    /* joint save below */
  });
  const quietHoursEnd = useSectionSave(loadedForm?.quietHoursEnd ?? 8, async () => {
    /* joint save below */
  });
  const [timingSaving, setTimingSaving] = useState(false);
  const [timingSaved, setTimingSaved] = useState(false);
  const [timingError, setTimingError] = useState<string | null>(null);
  const timingSavedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timingSavedTimerRef.current) clearTimeout(timingSavedTimerRef.current);
    },
    [],
  );
  const timingDirty = deadlineHours.dirty || quietHoursStart.dirty || quietHoursEnd.dirty;
  async function saveTimingSection() {
    if (!projectId) return;
    setTimingSaving(true);
    setTimingError(null);
    try {
      await updateSettings(projectId, {
        deadlineHours: Number(deadlineHours.value),
        quietHoursStart: Number(quietHoursStart.value),
        quietHoursEnd: Number(quietHoursEnd.value),
      });
      setTimingSaved(true);
      if (timingSavedTimerRef.current) clearTimeout(timingSavedTimerRef.current);
      timingSavedTimerRef.current = setTimeout(() => setTimingSaved(false), 2500);
    } catch (e) {
      setTimingError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setTimingSaving(false);
    }
  }

  const replyTo = useSectionSave(loadedForm?.replyTo ?? '', async (v) => {
    if (!projectId) return;
    await updateSettings(projectId, { replyTo: v || undefined });
  });

  const fromLocalPart = useSectionSave(loadedForm?.fromLocalPart ?? 'hello', async (v) => {
    if (!projectId) return;
    await updateSettings(projectId, { fromLocalPart: v || undefined });
  });

  const voiceInstructions = useSectionSave(loadedForm?.voiceInstructions ?? '', async (v) => {
    if (!projectId) return;
    await updateSettings(projectId, { voiceInstructions: v });
  });

  if (loadError) {
    return (
      <div className="py-12 px-8">
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!loadedForm) {
    return <SettingsSkeleton />;
  }

  return (
    <div className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6">
      {/* SectionHead spans full width so the sub right-aligns to screen edge */}
      <SectionHead
        eyebrow="Settings"
        heading={
          <>
            Configure your <em>project</em>
          </>
        }
        sub="Email sending, frequency, quiet hours, and domain verification."
        className="mb-2"
      />

      <div className="max-w-[960px]">
        <Tabs tabs={SETTINGS_TABS} hashSync legacyHashAliases={LEGACY_ANCHOR_TO_TAB}>
          {(active) => (
            <>
              {/* ── Sending tab ─────────────────────────────────────────── */}
              {active === 'sending' && (
                <div className="space-y-6">
                  {projectId && <SendingDomainSection projectId={projectId} />}
                  {projectId && <AssistantNameSection projectId={projectId} />}

                  {/* Auto-send toggle */}
                  <SettingsSection
                    eyebrow="Sending"
                    title="Auto-send"
                    onSave={() => {
                      void autoSend.save();
                    }}
                    saving={autoSend.saving}
                    dirty={autoSend.dirty}
                    saved={autoSend.saved}
                    error={autoSend.error}
                  >
                    <div className="flex items-center gap-3">
                      <Checkbox
                        id="auto-send"
                        checked={autoSend.value}
                        onCheckedChange={(v) => autoSend.setValue(v === true)}
                        aria-label="Auto-send enabled"
                      />
                      <Label htmlFor="auto-send" className="text-sm font-medium text-charcoal">
                        Enable auto-send
                      </Label>
                    </div>
                    <p className="text-[13px] text-charcoal-soft">
                      When enabled, approved drafts are sent automatically before the deadline.
                    </p>
                  </SettingsSection>

                  {/* Frequency preset */}
                  <SettingsSection
                    eyebrow="Frequency"
                    title="Email frequency"
                    onSave={() => {
                      void frequency.save();
                    }}
                    saving={frequency.saving}
                    dirty={frequency.dirty}
                    saved={frequency.saved}
                    error={frequency.error}
                  >
                    <RadioGroup
                      value={frequency.value}
                      onValueChange={(value) => frequency.setValue(value as FrequencyPreset)}
                      className="space-y-3"
                    >
                      {FREQUENCY_PRESETS.map((preset) => (
                        <label
                          key={preset.value}
                          htmlFor={`frequencyPreset-${preset.value}`}
                          className="flex items-start gap-3 cursor-pointer"
                          aria-label={`Frequency preset: ${preset.label}`}
                        >
                          <RadioGroupItem
                            id={`frequencyPreset-${preset.value}`}
                            value={preset.value}
                            className="mt-0.5"
                          />
                          <div>
                            <p className="text-sm font-medium text-charcoal">{preset.label}</p>
                            <p className="text-[13px] text-charcoal-soft">{preset.description}</p>
                          </div>
                        </label>
                      ))}
                    </RadioGroup>
                  </SettingsSection>

                  {/* Deadline and quiet hours */}
                  <SettingsSection
                    eyebrow="Timing"
                    title="Timing"
                    onSave={() => {
                      void saveTimingSection();
                    }}
                    saving={timingSaving}
                    dirty={timingDirty}
                    saved={timingSaved}
                    error={timingError}
                  >
                    <div>
                      <Label
                        htmlFor="deadline-hours"
                        className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                      >
                        Deadline (hours)
                      </Label>
                      <Input
                        id="deadline-hours"
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={72}
                        value={deadlineHours.value}
                        onChange={(e) => deadlineHours.setValue(Number(e.target.value))}
                        className="mt-1.5 w-32 font-mono"
                        aria-label="Deadline hours"
                      />
                      <p className="mt-1 text-[11px] font-mono text-charcoal-soft">
                        Hours before a pending draft expires (1–72).
                      </p>
                    </div>

                    <div className="flex flex-col gap-4 sm:flex-row">
                      <div>
                        <Label
                          htmlFor="quiet-start"
                          className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                        >
                          Quiet hours start
                        </Label>
                        <Input
                          id="quiet-start"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={23}
                          value={quietHoursStart.value}
                          onChange={(e) => quietHoursStart.setValue(Number(e.target.value))}
                          className="mt-1.5 w-24 font-mono"
                          aria-label="Quiet hours start"
                        />
                      </div>
                      <div>
                        <Label
                          htmlFor="quiet-end"
                          className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                        >
                          Quiet hours end
                        </Label>
                        <Input
                          id="quiet-end"
                          type="number"
                          inputMode="numeric"
                          min={0}
                          max={23}
                          value={quietHoursEnd.value}
                          onChange={(e) => quietHoursEnd.setValue(Number(e.target.value))}
                          className="mt-1.5 w-24 font-mono"
                          aria-label="Quiet hours end"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] font-mono text-charcoal-soft">
                      Emails will not be sent during this window (in the project timezone).
                    </p>
                  </SettingsSection>

                  {/* Reply-to */}
                  <SettingsSection
                    eyebrow="Reply-to"
                    title="Reply-to address"
                    description="Where replies should land. Leave blank to use your sending domain."
                    onSave={() => {
                      void replyTo.save();
                    }}
                    saving={replyTo.saving}
                    dirty={replyTo.dirty}
                    saved={replyTo.saved}
                    error={replyTo.error}
                  >
                    <div>
                      <Label
                        htmlFor="reply-to"
                        className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                      >
                        Reply-to
                      </Label>
                      <Input
                        id="reply-to"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        value={replyTo.value}
                        onChange={(e) => replyTo.setValue(e.target.value)}
                        placeholder="support@yourdomain.com"
                        className="mt-1.5"
                        aria-label="Reply-to address"
                      />
                    </div>
                  </SettingsSection>

                  {/* From address — local part */}
                  <SettingsSection
                    eyebrow="From"
                    title="Sender address"
                    description="The local part of the From: address used for autopilot emails. Lowercase letters, digits, dots, underscores, or dashes."
                    onSave={() => {
                      void fromLocalPart.save();
                    }}
                    saving={fromLocalPart.saving}
                    dirty={fromLocalPart.dirty}
                    saved={fromLocalPart.saved}
                    error={fromLocalPart.error}
                  >
                    <div>
                      <Label
                        htmlFor="from-local-part"
                        className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                      >
                        Send from
                      </Label>
                      <div className="mt-1.5 flex items-center gap-2">
                        <Input
                          id="from-local-part"
                          type="text"
                          value={fromLocalPart.value}
                          onChange={(e) => fromLocalPart.setValue(e.target.value.toLowerCase())}
                          placeholder="hello"
                          className="font-mono"
                          aria-label="From address local part"
                          maxLength={64}
                        />
                        <span className="font-mono text-[12px] text-charcoal-soft whitespace-nowrap">
                          @your-domain
                        </span>
                      </div>
                      <p className="text-[11px] font-mono text-charcoal-soft mt-1.5">
                        Examples: <code>hello</code>, <code>team</code>, <code>support</code>.
                      </p>
                    </div>
                  </SettingsSection>

                  {/* Voice & tone notes */}
                  <SettingsSection
                    eyebrow="Voice"
                    title="Voice & tone notes"
                    description="Free-text instructions the AI follows when drafting emails. Layered on top of your captured brand voice. Leave blank to use brand defaults."
                    onSave={() => {
                      void voiceInstructions.save();
                    }}
                    saving={voiceInstructions.saving}
                    dirty={voiceInstructions.dirty}
                    saved={voiceInstructions.saved}
                    error={voiceInstructions.error}
                  >
                    <div>
                      <Label
                        htmlFor="voice-instructions"
                        className="text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
                      >
                        Instructions
                      </Label>
                      <Textarea
                        id="voice-instructions"
                        value={voiceInstructions.value}
                        onChange={(e) => voiceInstructions.setValue(e.target.value)}
                        placeholder={
                          'Casual, lowercase. No exclamation marks. Sign off as Kostya.\nKeep paragraphs short — two sentences max.'
                        }
                        className="mt-1.5 min-h-[120px]"
                        maxLength={2000}
                        aria-label="Voice and tone instructions"
                      />
                      <p className="text-[11px] font-mono text-charcoal-soft mt-1.5">
                        {voiceInstructions.value.length} / 2000 characters.
                      </p>
                    </div>
                  </SettingsSection>

                  {/* Avatar */}
                  {projectId && settings && (
                    <AvatarSection
                      projectId={projectId}
                      hasAvatar={settings.hasAvatar}
                      avatarUpdatedAt={settings.avatarUpdatedAt}
                      onChange={(next) => setSettings(next)}
                    />
                  )}
                </div>
              )}

              {/* ── Targeting tab ──────────────────────────────────────── */}
              {active === 'targeting' && (
                <div className="space-y-6">
                  {projectId && (
                    <section id="trigger-rules">
                      <SettingsSection
                        eyebrow="Trigger rules"
                        title="Trigger rules"
                        description="Standard and custom rules that determine when follow-up emails are generated. Standard rules can only be toggled; custom rules can be deleted or refreshed."
                      >
                        <TriggerRulesSection projectId={projectId} />
                      </SettingsSection>
                    </section>
                  )}
                  {projectId && <KeyActionsSection projectId={projectId} />}
                </div>
              )}

              {/* ── Content tab ────────────────────────────────────────── */}
              {active === 'content' && (
                <div className="space-y-6">
                  {projectId && (
                    <section id="brand-profile">
                      <SettingsSection
                        eyebrow="Brand profile"
                        title="Brand profile"
                        description="Visual and voice DNA captured from your landing page. Re-scan to update, or edit fields manually."
                      >
                        <BrandProfileSection projectId={projectId} />
                      </SettingsSection>
                    </section>
                  )}
                  {/* Email footer — brand + CAN-SPAM compliance */}
                  {projectId && settings && (
                    <section id="email-footer">
                      <EmailFooterSection projectId={projectId} settings={settings} />
                    </section>
                  )}
                  {projectId && (
                    <SettingsSection
                      eyebrow="Templates"
                      title="Email templates"
                      description="Brand-aware MJML templates generated from your profile. Preview each layout and set one as the default for outgoing emails."
                    >
                      <TemplatesGrid projectId={projectId} />
                    </SettingsSection>
                  )}
                  {projectId && <KnowledgeBaseSection projectId={projectId} />}
                  {projectId && (
                    <section id="memory">
                      <MemorySection projectId={projectId} />
                    </section>
                  )}
                  {projectId && (
                    <section id="voice-fine-tune">
                      <VoiceFineTuneSection projectId={projectId} />
                    </section>
                  )}
                </div>
              )}

              {/* ── Integrations tab ───────────────────────────────────── */}
              {active === 'integrations' && (
                <div className="space-y-6">
                  {projectId && <DevelopersSection projectId={projectId} />}
                  {projectId && (
                    <section id="mcp-keys">
                      <McpKeysSection projectId={projectId} />
                    </section>
                  )}
                  {projectId && (
                    <section id="mcp-activity">
                      <McpActivityTimeline projectId={projectId} />
                    </section>
                  )}
                </div>
              )}
            </>
          )}
        </Tabs>
      </div>
    </div>
  );
}

// ── Tab definitions ──────────────────────────────────────────────────────────

// The 'targeting' slug is preserved as the internal tab value so deep links
// (LEGACY_ANCHOR_TO_TAB below) keep resolving. Only the founder-facing label
// changed: "Targeting" → "Events" per R35 — the founder said "Targeting is
// advertising; these are events or key events / segments."
const SETTINGS_TABS: TabDef[] = [
  { value: 'sending', label: 'Sending' },
  { value: 'targeting', label: 'Events' },
  { value: 'content', label: 'Content' },
  { value: 'integrations', label: 'Integrations' },
];

// Older deep links into individual sections still resolve to the tab that
// now contains them. The Tabs component reads the hash on mount and on
// `hashchange`, so a `/projects/settings#trigger-rules` link selects the
// Targeting tab automatically; the inner anchor scroll behaviour still works
// because the section's `id` survived the move.
const LEGACY_ANCHOR_TO_TAB: Record<string, string> = {
  'trigger-rules': 'targeting',
  'brand-profile': 'content',
  // The Email footer section moved from Sending → Content on 2026-05-28.
  // Anyone deep-linking to /settings#email-footer (chat suggestions,
  // banners, support links) keeps landing on the right place.
  'email-footer': 'content',
  'api-keys': 'integrations',
  'mcp-keys': 'integrations',
  'mcp-activity': 'integrations',
  // Back-compat — old emails / bookmarks may still link to #claude-activity.
  'claude-activity': 'integrations',
  developers: 'integrations',
};
