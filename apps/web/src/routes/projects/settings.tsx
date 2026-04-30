// Settings route — project configuration form.
import { useEffect, useRef, useState } from 'react';
import {
  getSettings,
  updateSettings,
  type ProjectSettings,
  type UpdateSettingsDto,
  type FrequencyPreset,
} from '@/lib/settings-client';
import { get as getEmailDomain, type EmailDomain } from '@/lib/email-domain-client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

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

// ─────────────────────────────────────────────────────────────────────────────
// Sending domain section — re-displays DKIM/Return-Path/DMARC records so the
// founder can manage the domain after onboarding closes. Read-only for now;
// "Change domain" flow tracked as a follow-up.
// ─────────────────────────────────────────────────────────────────────────────

function CopyButton({ value, ariaLabel }: { value: string; ariaLabel: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function handleCopy() {
    void navigator.clipboard.writeText(value).then(() => {
      setCopied(true);
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 2000);
    });
  }

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel}
      className={[
        'ml-2 shrink-0 rounded px-2 py-0.5 text-xs font-medium transition-colors',
        copied ? 'bg-green-100 text-green-700' : 'bg-gray-100 text-gray-600 hover:bg-gray-200',
      ].join(' ')}
    >
      {copied ? 'Copied' : 'Copy'}
    </button>
  );
}

function DnsRecordRow({
  label,
  hostLabel,
  host,
  valueLabel,
  value,
}: {
  label: string;
  hostLabel: string;
  host: string;
  valueLabel: string;
  value: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 text-xs font-medium text-gray-500 pt-0.5">{hostLabel}</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{host}</span>
          <CopyButton value={host} ariaLabel={`Copy ${label} host`} />
        </div>
      </div>
      <div className="flex items-start gap-2">
        <span className="w-20 shrink-0 text-xs font-medium text-gray-500 pt-0.5">{valueLabel}</span>
        <div className="flex flex-1 items-center min-w-0">
          <span className="break-all font-mono text-xs text-gray-900">{value}</span>
          <CopyButton value={value} ariaLabel={`Copy ${label} value`} />
        </div>
      </div>
    </div>
  );
}

function StatusBadge({ status }: { status: EmailDomain['status'] }) {
  if (status === 'verified') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-700">
        ✓ DKIM verified
      </span>
    );
  }
  if (status === 'verification_failed') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-800">
        ⚠ Verification failed
      </span>
    );
  }
  // pending_dns / trial_active
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
      Awaiting DNS
    </span>
  );
}

// Re-fetches the email domain every 30s while status is non-terminal so the
// founder watching Settings sees the badge auto-flip when DKIM finally verifies
// in the background. Stops polling once the row reaches `verified` or
// `verification_failed` — no point hammering the API after a terminal state.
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

    // Initial fetch
    void fetchAndMaybeStop().finally(() => {
      if (!cancelled) setLoading(false);
    });

    // Poll while in non-terminal state. The first fetchAndMaybeStop() above will
    // also clear this interval if the initial response is already terminal.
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
      <section className="bg-white rounded-lg border border-gray-200 p-6">
        <p className="text-sm text-gray-500">Loading sending domain…</p>
      </section>
    );
  }

  if (!domain) {
    return (
      <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-2">
        <h2 className="text-base font-semibold text-gray-900">Sending domain</h2>
        <p className="text-sm text-gray-500">
          You haven&apos;t configured a sending domain yet.{' '}
          <a href="/onboarding/email-domain" className="text-blue-600 hover:underline">
            Set one up →
          </a>
        </p>
        {error && (
          <p className="text-xs text-red-600" role="alert">
            {error}
          </p>
        )}
      </section>
    );
  }

  return (
    <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-base font-semibold text-gray-900">Sending domain</h2>
          <p className="mt-1 text-sm text-gray-500">
            Emails send from <span className="font-mono font-medium">{domain.name}</span>.
            {domain.transientSendActive && <> Trial subdomain active until DKIM verifies.</>}
          </p>
        </div>
        <StatusBadge status={domain.status} />
      </div>

      <div className="rounded-md border border-gray-200 bg-gray-50 divide-y divide-gray-100">
        <div className="p-3 space-y-2">
          <div className="text-xs font-semibold text-gray-700">DKIM (TXT)</div>
          <DnsRecordRow
            label="DKIM"
            hostLabel="Host"
            host={domain.dkimHost}
            valueLabel="Value"
            value={domain.dkimTextValue}
          />
        </div>
        <div className="p-3 space-y-2">
          <div className="text-xs font-semibold text-gray-700">Return-Path (CNAME)</div>
          <DnsRecordRow
            label="Return-Path"
            hostLabel="Host"
            host={domain.returnPathHost}
            valueLabel="Target"
            value={domain.returnPathCNAMEValue}
          />
        </div>
      </div>

      <div>
        <button
          type="button"
          onClick={() => setShowDmarc((s) => !s)}
          className="text-xs text-gray-500 hover:text-gray-700"
          aria-label={showDmarc ? 'Hide optional DMARC record' : 'Show optional DMARC record'}
          aria-expanded={showDmarc}
        >
          {showDmarc ? '▾' : '▸'} Optional: DMARC record (improves deliverability)
        </button>
        {showDmarc && (
          <div className="mt-2 rounded-md border border-gray-200 bg-gray-50 p-3 space-y-2">
            <div className="text-xs font-semibold text-gray-700">DMARC (TXT)</div>
            <DnsRecordRow
              label="DMARC"
              hostLabel="Host"
              host="_dmarc"
              valueLabel="Value"
              value={domain.recommendedDmarcTxt}
            />
          </div>
        )}
      </div>
    </section>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// Main settings route
// ─────────────────────────────────────────────────────────────────────────────

export function Settings() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [, setSettings] = useState<ProjectSettings | null>(null);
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
      <div className="min-h-screen bg-gray-50 py-8 px-6">
        <p className="text-sm text-red-600" role="alert">
          {loadError}
        </p>
      </div>
    );
  }

  if (!form) {
    return (
      <div className="min-h-screen bg-gray-50 py-8 px-6 flex items-center justify-center">
        <p className="text-sm text-gray-500">Loading settings…</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-6">
      <div className="max-w-2xl mx-auto space-y-8">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Settings</h1>
          <p className="mt-1 text-sm text-gray-500">
            Configure email sending and delivery preferences.
          </p>
        </div>

        {projectId && <SendingDomainSection projectId={projectId} />}

        <form
          onSubmit={(e) => {
            void handleSubmit(e);
          }}
          className="space-y-8"
          aria-label="Settings form"
        >
          {/* Auto-send toggle */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Sending</h2>

            <div className="flex items-center gap-3">
              <input
                id="auto-send"
                type="checkbox"
                checked={form.autoSendEnabled}
                onChange={(e) => handleChange('autoSendEnabled', e.target.checked)}
                className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                aria-label="Auto-send enabled"
              />
              <Label htmlFor="auto-send">Enable auto-send</Label>
            </div>
            <p className="text-sm text-gray-500">
              When enabled, approved drafts are sent automatically before the deadline.
            </p>
          </section>

          {/* Frequency preset */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Email frequency</h2>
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
                    className="mt-0.5 h-4 w-4 text-blue-600 border-gray-300 focus:ring-blue-500"
                  />
                  <div>
                    <p className="text-sm font-medium text-gray-900">{preset.label}</p>
                    <p className="text-sm text-gray-500">{preset.description}</p>
                  </div>
                </label>
              ))}
            </div>
          </section>

          {/* Deadline and quiet hours */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Timing</h2>

            <div>
              <Label htmlFor="deadline-hours">Deadline (hours)</Label>
              <Input
                id="deadline-hours"
                type="number"
                min={1}
                max={72}
                value={form.deadlineHours}
                onChange={(e) => handleChange('deadlineHours', Number(e.target.value))}
                className="mt-1 w-32"
                aria-label="Deadline hours"
              />
              <p className="mt-1 text-xs text-gray-400">
                Hours before a pending draft expires (1–72).
              </p>
            </div>

            <div className="flex gap-4">
              <div>
                <Label htmlFor="quiet-start">Quiet hours start</Label>
                <Input
                  id="quiet-start"
                  type="number"
                  min={0}
                  max={23}
                  value={form.quietHoursStart}
                  onChange={(e) => handleChange('quietHoursStart', Number(e.target.value))}
                  className="mt-1 w-24"
                  aria-label="Quiet hours start"
                />
              </div>
              <div>
                <Label htmlFor="quiet-end">Quiet hours end</Label>
                <Input
                  id="quiet-end"
                  type="number"
                  min={0}
                  max={23}
                  value={form.quietHoursEnd}
                  onChange={(e) => handleChange('quietHoursEnd', Number(e.target.value))}
                  className="mt-1 w-24"
                  aria-label="Quiet hours end"
                />
              </div>
            </div>
            <p className="text-xs text-gray-400">
              Emails will not be sent during this window (in the project timezone).
            </p>
          </section>

          {/* Reply-to */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Reply-to address</h2>
            <p className="text-sm text-gray-500">
              Where replies should land. Leave blank to use your sending domain.
            </p>

            <div>
              <Label htmlFor="reply-to">Reply-to</Label>
              <Input
                id="reply-to"
                type="email"
                value={form.replyTo}
                onChange={(e) => handleChange('replyTo', e.target.value)}
                placeholder="support@yourdomain.com"
                className="mt-1"
                aria-label="Reply-to address"
              />
            </div>
          </section>

          {/* Submit */}
          <div className="flex items-center gap-4">
            <Button type="submit" disabled={saving} aria-label="Save settings">
              {saving ? 'Saving…' : 'Save settings'}
            </Button>
            {submitSuccess && <p className="text-sm text-green-600">Settings saved.</p>}
            {submitError && (
              <p className="text-sm text-red-600" role="alert">
                {submitError}
              </p>
            )}
          </div>
        </form>
      </div>
    </div>
  );
}
