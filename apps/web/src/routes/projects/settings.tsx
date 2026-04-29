// Settings route — project configuration form.
import { useEffect, useState } from 'react';
import {
  getSettings,
  updateSettings,
  sendTestEmail,
  type ProjectSettings,
  type UpdateSettingsDto,
  type FrequencyPreset,
} from '@/lib/settings-client';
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
  fromAddress: string;
  replyTo: string;
  // SMTP fields — write-only (never pre-filled from server)
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
}

function settingsToForm(s: ProjectSettings): FormState {
  return {
    frequencyPreset: s.frequencyPreset,
    deadlineHours: s.deadlineHours,
    quietHoursStart: s.quietHoursStart,
    quietHoursEnd: s.quietHoursEnd,
    autoSendEnabled: s.autoSendEnabled,
    fromAddress: s.fromAddress ?? '',
    replyTo: s.replyTo ?? '',
    // SMTP: never pre-fill from server response (write-only)
    smtpHost: '',
    smtpPort: '587',
    smtpUser: '',
    smtpPass: '',
    smtpSecure: false,
  };
}

export function Settings() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [settings, setSettings] = useState<ProjectSettings | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccess, setSubmitSuccess] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testEmailStatus, setTestEmailStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>(
    'idle',
  );
  const [testEmailError, setTestEmailError] = useState<string | null>(null);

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
      fromAddress: form.fromAddress || undefined,
      replyTo: form.replyTo || undefined,
    };

    // Only include SMTP if the user has entered a host
    if (form.smtpHost.trim()) {
      dto.smtp = {
        host: form.smtpHost,
        port: Number(form.smtpPort),
        user: form.smtpUser,
        pass: form.smtpPass,
        secure: form.smtpSecure,
      };
    }

    try {
      const updated = await updateSettings(projectId, dto);
      setSettings(updated);
      // Re-apply non-SMTP fields; keep SMTP fields cleared (write-only)
      setForm((prev) => (prev ? { ...settingsToForm(updated) } : prev));
      setSubmitSuccess(true);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Failed to save settings');
    } finally {
      setSaving(false);
    }
  }

  async function handleTestEmail() {
    if (!projectId) return;
    setTestEmailStatus('sending');
    setTestEmailError(null);
    try {
      await sendTestEmail(projectId);
      setTestEmailStatus('sent');
    } catch (err) {
      setTestEmailStatus('error');
      setTestEmailError(err instanceof Error ? err.message : 'Failed to send test email');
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

  if (!form || !settings) {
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

          {/* From address + reply-to */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <h2 className="text-base font-semibold text-gray-900">Email address</h2>

            <div>
              <Label htmlFor="from-address">From address</Label>
              <Input
                id="from-address"
                type="email"
                value={form.fromAddress}
                onChange={(e) => handleChange('fromAddress', e.target.value)}
                placeholder="hello@yourdomain.com"
                className="mt-1"
                aria-label="From address"
              />
            </div>

            <div>
              <Label htmlFor="reply-to">Reply-to address</Label>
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

          {/* SMTP configuration */}
          <section className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <h2 className="text-base font-semibold text-gray-900">SMTP configuration</h2>
                <p className="mt-1 text-sm text-gray-500">
                  {settings.smtpConfigured
                    ? `Configured (host: ${settings.smtpHostMasked ?? '***'}, user: ${settings.smtpUserMasked ?? '***'})`
                    : 'Not configured — enter credentials below to enable custom SMTP.'}
                </p>
              </div>
            </div>

            <p className="text-xs text-gray-400">
              Leave blank to keep existing SMTP credentials. Credentials are encrypted at rest.
            </p>

            <div className="grid grid-cols-2 gap-4">
              <div className="col-span-2 sm:col-span-1">
                <Label htmlFor="smtp-host">SMTP host</Label>
                <Input
                  id="smtp-host"
                  type="text"
                  value={form.smtpHost}
                  onChange={(e) => handleChange('smtpHost', e.target.value)}
                  placeholder="smtp.mailgun.org"
                  className="mt-1"
                  aria-label="SMTP host"
                />
              </div>
              <div>
                <Label htmlFor="smtp-port">Port</Label>
                <Input
                  id="smtp-port"
                  type="number"
                  min={1}
                  max={65535}
                  value={form.smtpPort}
                  onChange={(e) => handleChange('smtpPort', e.target.value)}
                  className="mt-1"
                  aria-label="SMTP port"
                />
              </div>
              <div>
                <Label htmlFor="smtp-user">Username</Label>
                <Input
                  id="smtp-user"
                  type="text"
                  value={form.smtpUser}
                  onChange={(e) => handleChange('smtpUser', e.target.value)}
                  className="mt-1"
                  aria-label="SMTP username"
                />
              </div>
              <div>
                <Label htmlFor="smtp-pass">Password</Label>
                <Input
                  id="smtp-pass"
                  type="password"
                  value={form.smtpPass}
                  onChange={(e) => handleChange('smtpPass', e.target.value)}
                  placeholder="Write-only — never displayed"
                  className="mt-1"
                  aria-label="SMTP password"
                  autoComplete="new-password"
                />
              </div>
              <div className="col-span-2 flex items-center gap-2">
                <input
                  id="smtp-secure"
                  type="checkbox"
                  checked={form.smtpSecure}
                  onChange={(e) => handleChange('smtpSecure', e.target.checked)}
                  className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                  aria-label="SMTP TLS/SSL secure"
                />
                <Label htmlFor="smtp-secure">Use TLS/SSL</Label>
              </div>
            </div>

            {/* Test email */}
            <div className="flex items-center gap-3 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  void handleTestEmail();
                }}
                disabled={testEmailStatus === 'sending'}
                aria-label="Send test email"
              >
                {testEmailStatus === 'sending' ? 'Sending…' : 'Send test email'}
              </Button>
              {testEmailStatus === 'sent' && (
                <p className="text-sm text-green-600">Test email sent.</p>
              )}
              {testEmailStatus === 'error' && (
                <p className="text-sm text-red-600" role="alert">
                  {testEmailError}
                </p>
              )}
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
