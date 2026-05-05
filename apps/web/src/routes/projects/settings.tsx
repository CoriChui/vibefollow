// Settings route — mid-century redesign.
// ALL existing forms, form fields, queries, mutations, and data-hooks are
// byte-identical to the previous implementation; only styling has changed.
import { useEffect, useState } from 'react';
import { useChatContext } from '@/lib/chat-context';
import {
  getSettings,
  updateSettings,
  type ProjectSettings,
  type UpdateSettingsDto,
  type FrequencyPreset,
} from '@/lib/settings-client';
import { get as getEmailDomain, type EmailDomain } from '@/lib/email-domain-client';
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
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill } from '@/components/ui/badge';
import { DnsRow } from '@/components/ui/dns-row';
import { SectionHead } from '@/components/ui/section-head';
import { DocumentUpload } from '@/components/knowledge-base/document-upload';
import { ExtractionReview } from '@/components/knowledge-base/extraction-review';
import type { ExtractionResult, CommitResult } from '@/lib/kb-upload-client';
import { ApiKeysSection } from '@/components/api-keys-section';
import { McpKeysSection } from '@/components/mcp-keys-section';
import { Tabs, type TabDef } from '@/components/ui/tabs';
import { ClaudeActivityTimeline } from '@/components/claude-activity-timeline';
import { BrandProfileSection } from '@/components/brand-profile/brand-profile-section';
import { TemplatesGrid } from '@/components/templates/TemplatesGrid';
import { TriggerRulesSection } from '@/components/trigger-rules-section';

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
}

function settingsToForm(s: ProjectSettings): FormState {
  return {
    frequencyPreset: s.frequencyPreset,
    deadlineHours: s.deadlineHours,
    quietHoursStart: s.quietHoursStart,
    quietHoursEnd: s.quietHoursEnd,
    autoSendEnabled: s.autoSendEnabled,
    replyTo: s.replyTo ?? '',
  };
}

// ─── Section wrapper ──────────────────────────────────────────────────────────

function SettingsSection({
  eyebrow,
  title,
  description,
  children,
}: {
  eyebrow: string;
  title: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <Card variant="paper" className="p-6 lg:p-7 space-y-5">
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
    </Card>
  );
}

// ─── Sending Domain section ───────────────────────────────────────────────────

const SETTINGS_DOMAIN_POLL_MS = 30_000;

function SendingDomainSection({ projectId }: { projectId: string }) {
  const [domain, setDomain] = useState<EmailDomain | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showDmarc, setShowDmarc] = useState(false);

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
      <Card variant="paper" className="p-8">
        <p className="text-sm text-charcoal-soft font-mono">Loading sending domain…</p>
      </Card>
    );
  }

  if (!domain) {
    return (
      <Card variant="paper" className="p-8 space-y-4">
        <Eyebrow tone="rust" prefix="arrow">
          Sending domain
        </Eyebrow>
        <h2 className="font-serif font-bold text-[20px] text-charcoal [font-variation-settings:'opsz'_20,'SOFT'_50]">
          No domain configured
        </h2>
        <p className="text-[13px] text-charcoal-soft">
          You haven&apos;t configured a sending domain yet.{' '}
          <a href="/onboarding/email-domain" className="text-teal-deep underline">
            Set one up →
          </a>
        </p>
        {error && (
          <p className="text-xs text-rust" role="alert">
            {error}
          </p>
        )}
      </Card>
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

  return (
    <Card variant="paper" className="p-6 lg:p-7 space-y-5">
      {/* Domain header */}
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1">
          <Eyebrow tone="rust" prefix="arrow">
            Sending domain
          </Eyebrow>
          <h2
            className="font-serif font-bold text-charcoal [font-variation-settings:'opsz'_26,'SOFT'_30]"
            style={{ fontSize: '26px' }}
          >
            {domain.name}
          </h2>
          {domain.transientSendActive && (
            <p className="text-[12px] text-charcoal-soft">
              Trial subdomain active until DKIM verifies.
            </p>
          )}
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <Pill variant={domainStatusVariant}>{domainStatusLabel}</Pill>
          <Button variant="primary" size="sm">
            Re-check DNS
          </Button>
        </div>
      </div>

      {/* DNS table */}
      <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
        {/* Column headers */}
        <div
          className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
          style={{ gridTemplateColumns: '80px 1fr 130px 110px' }}
        >
          <span>Type</span>
          <span>Name / Value</span>
          <span>Status</span>
          <span />
        </div>

        {/* DKIM row */}
        <div className="border-b-[1.5px] border-line">
          <div className="px-5 pt-3 text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            DKIM (TXT)
          </div>
          <DnsRow
            type="TXT"
            name={domain.dkimHost}
            value={domain.dkimTextValue}
            status={domain.status === 'verified' ? 'verified' : 'pending'}
          />
        </div>

        {/* Return-Path row */}
        <DnsRow
          type="CNAME"
          name={domain.returnPathHost}
          value={domain.returnPathCNAMEValue}
          status="pending"
        />

        {/* DMARC toggle */}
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
                value={domain.recommendedDmarcTxt}
                status="pending"
              />
            </div>
          )}
        </div>
      </div>

      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </Card>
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

  return (
    <div className="grid grid-cols-12 items-center gap-3 px-5 py-3 hover:bg-cream border-b-[1.5px] border-line last:border-b-0">
      <div className="col-span-5 min-w-0">
        <p className="font-mono text-[13px] text-charcoal truncate" title={action.eventNames[0]}>
          {action.eventNames[0]}
        </p>
      </div>
      <div className="col-span-2">
        <Input
          type="number"
          min={1}
          max={10}
          value={weight}
          onChange={(e) => setWeight(Number(e.target.value))}
          aria-label={`Weight for ${action.name}`}
          className="h-8 text-sm font-mono"
        />
      </div>
      <label className="col-span-2 flex items-center gap-1.5 text-xs text-charcoal-soft cursor-pointer">
        <input
          type="checkbox"
          checked={isConversion}
          onChange={(e) => setIsConversion(e.target.checked)}
          aria-label={`Mark ${action.name} as conversion event`}
          className="h-4 w-4 rounded border-charcoal accent-orange focus:ring-orange"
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
            min={1}
            max={10}
            value={weight}
            onChange={(e) => setWeight(Number(e.target.value))}
            className="mt-1 h-8 text-sm font-mono"
          />
        </div>
        <label className="sm:col-span-3 flex items-center gap-1.5 mt-6 text-xs text-charcoal-soft cursor-pointer">
          <input
            id="new-ka-conversion"
            type="checkbox"
            checked={isConversion}
            onChange={(e) => setIsConversion(e.target.checked)}
            className="h-4 w-4 rounded border-charcoal accent-orange focus:ring-orange"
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

      {loading && <p className="text-sm text-charcoal-soft font-mono">Loading key actions…</p>}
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

// ─── Main Settings route ──────────────────────────────────────────────────────

export function Settings() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setSettings] = useState<ProjectSettings | null>(null);
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'settings' });
    return () => setChatContext({ kind: 'none' });
  }, [setChatContext]);
  const [form, setForm] = useState<FormState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!projectId) {
      setLoadError('No active project selected. Go to Projects and select one.');
      return;
    }

    getSettings(projectId)
      .then((s) => {
        setSettings(s);
        setForm(settingsToForm(s));
      })
      .catch((err) => {
        setLoadError(err instanceof Error ? err.message : 'Failed to load settings');
      });
  }, [projectId]);

  function handleChange<K extends keyof FormState>(key: K, value: FormState[K]) {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
    setSubmitSuccess(false);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form || !projectId) return;

    setSubmitError(null);
    setSubmitSuccess(false);
    setSaving(true);

    const dto: UpdateSettingsDto = {
      frequencyPreset: form.frequencyPreset,
      deadlineHours: Number(form.deadlineHours),
      quietHoursStart: Number(form.quietHoursStart),
      quietHoursEnd: Number(form.quietHoursEnd),
      autoSendEnabled: form.autoSendEnabled,
      replyTo: form.replyTo || undefined,
    };

    try {
      const updated = await updateSettings(projectId, dto);
      setSettings(updated);
      setForm(settingsToForm(updated));
      setSubmitSuccess(true);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  if (loadError) {
    return (
      <div className="py-12 px-8">
        <p className="text-sm text-rust" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!form) {
    return (
      <div className="py-12 px-8 flex items-center justify-center">
        <p className="text-sm text-charcoal-soft font-mono">Loading settings…</p>
      </div>
    );
  }

  return (
    <div className="py-8 px-8 lg:px-12 space-y-6">
      {/* SectionHead spans full width so the sub right-aligns to screen edge */}
      <SectionHead
        eyebrow="§ 05 — Settings"
        heading={
          <>
            Configure your <em>project.</em>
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
                  <form
                    onSubmit={(e) => {
                      void handleSubmit(e);
                    }}
                    className="space-y-6"
                    aria-label="Settings form"
                  >
                    {/* Auto-send toggle */}
                    <SettingsSection eyebrow="Sending" title="Auto-send">
                      <div className="flex items-center gap-3">
                        <input
                          id="auto-send"
                          type="checkbox"
                          checked={form.autoSendEnabled}
                          onChange={(e) => handleChange('autoSendEnabled', e.target.checked)}
                          className="h-4 w-4 rounded border-charcoal accent-orange focus:ring-orange"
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
                    <SettingsSection eyebrow="Frequency" title="Email frequency">
                      <div className="space-y-3">
                        {FREQUENCY_PRESETS.map((preset) => (
                          <label
                            key={preset.value}
                            className="flex items-start gap-3 cursor-pointer"
                            aria-label={`Frequency preset: ${preset.label}`}
                          >
                            <input
                              type="radio"
                              name="frequencyPreset"
                              value={preset.value}
                              checked={form.frequencyPreset === preset.value}
                              onChange={() => handleChange('frequencyPreset', preset.value)}
                              className="mt-0.5 h-4 w-4 accent-orange border-charcoal focus:ring-orange"
                            />
                            <div>
                              <p className="text-sm font-medium text-charcoal">{preset.label}</p>
                              <p className="text-[13px] text-charcoal-soft">{preset.description}</p>
                            </div>
                          </label>
                        ))}
                      </div>
                    </SettingsSection>

                    {/* Deadline and quiet hours */}
                    <SettingsSection eyebrow="Timing" title="Timing">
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
                          min={1}
                          max={72}
                          value={form.deadlineHours}
                          onChange={(e) => handleChange('deadlineHours', Number(e.target.value))}
                          className="mt-1.5 w-32 font-mono"
                          aria-label="Deadline hours"
                        />
                        <p className="mt-1 text-[11px] font-mono text-charcoal-soft">
                          Hours before a pending draft expires (1–72).
                        </p>
                      </div>

                      <div className="flex gap-4">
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
                            min={0}
                            max={23}
                            value={form.quietHoursStart}
                            onChange={(e) =>
                              handleChange('quietHoursStart', Number(e.target.value))
                            }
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
                            min={0}
                            max={23}
                            value={form.quietHoursEnd}
                            onChange={(e) => handleChange('quietHoursEnd', Number(e.target.value))}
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
                          value={form.replyTo}
                          onChange={(e) => handleChange('replyTo', e.target.value)}
                          placeholder="support@yourdomain.com"
                          className="mt-1.5"
                          aria-label="Reply-to address"
                        />
                      </div>
                    </SettingsSection>

                    {/* Submit */}
                    <div className="flex items-center gap-4 pt-2">
                      <Button
                        type="submit"
                        variant="primary"
                        disabled={saving}
                        aria-label="Save settings"
                      >
                        {saving ? 'Saving…' : 'Save settings'}
                      </Button>
                      {submitSuccess && (
                        <p className="text-sm text-teal-deep font-mono">Settings saved.</p>
                      )}
                      {submitError && (
                        <p className="text-sm text-rust" role="alert">
                          {submitError}
                        </p>
                      )}
                    </div>
                  </form>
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
                </div>
              )}

              {/* ── Integrations tab ───────────────────────────────────── */}
              {active === 'integrations' && (
                <div className="space-y-6">
                  {projectId && (
                    <section id="api-keys">
                      <ApiKeysSection projectId={projectId} />
                    </section>
                  )}
                  {projectId && (
                    <section id="mcp-keys">
                      <McpKeysSection projectId={projectId} />
                    </section>
                  )}
                  {projectId && (
                    <section id="claude-activity">
                      <ClaudeActivityTimeline projectId={projectId} />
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

const SETTINGS_TABS: TabDef[] = [
  { value: 'sending', label: 'Sending' },
  { value: 'targeting', label: 'Targeting' },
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
  'api-keys': 'integrations',
  'mcp-keys': 'integrations',
  'claude-activity': 'integrations',
};
