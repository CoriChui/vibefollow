import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { updateSettings, type UpdateSettingsDto } from '@/lib/settings-client';
import { useWizardState } from '@/lib/use-wizard-state';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

interface SmtpForm {
  fromAddress: string;
  replyTo: string;
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpPass: string;
  smtpSecure: boolean;
}

const DEFAULT_FORM: SmtpForm = {
  fromAddress: '',
  replyTo: '',
  smtpHost: '',
  smtpPort: '587',
  smtpUser: '',
  smtpPass: '',
  smtpSecure: false,
};

export function Step6EmailSmtp() {
  const navigate = useNavigate();
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const { setStep } = useWizardState(projectId);

  const [form, setForm] = useState<SmtpForm>(DEFAULT_FORM);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function handleChange<K extends keyof SmtpForm>(key: K, value: SmtpForm[K]) {
    setForm((prev) => ({ ...prev, [key]: value }));
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSubmitting(true);

    const dto: UpdateSettingsDto = {
      fromAddress: form.fromAddress || undefined,
      replyTo: form.replyTo || undefined,
    };

    if (form.smtpHost.trim()) {
      dto.smtp = {
        host: form.smtpHost.trim(),
        port: Number(form.smtpPort),
        user: form.smtpUser,
        pass: form.smtpPass,
        secure: form.smtpSecure,
      };
    }

    try {
      await updateSettings(projectId, dto);
      // SMTP password MUST NOT persist — clear it immediately after submission
      setForm((prev) => ({ ...prev, smtpPass: '' }));
      setStep(6);
      await navigate('/onboarding/api-key');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save email settings');
      // Clear SMTP password on error too
      setForm((prev) => ({ ...prev, smtpPass: '' }));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-gray-900">Email &amp; SMTP</h1>
        <p className="mt-1 text-sm text-gray-500">
          Configure the email address and SMTP server used to send your lifecycle emails.
        </p>
      </div>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-6"
        aria-label="Email and SMTP form"
      >
        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">Email addresses</h2>

          <div>
            <label htmlFor="from-address" className="block text-sm font-medium text-gray-700">
              From address
            </label>
            <input
              id="from-address"
              type="email"
              value={form.fromAddress}
              onChange={(e) => handleChange('fromAddress', e.target.value)}
              placeholder="hello@yourcompany.com"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="From address"
            />
          </div>

          <div>
            <label htmlFor="reply-to" className="block text-sm font-medium text-gray-700">
              Reply-to address
            </label>
            <input
              id="reply-to"
              type="email"
              value={form.replyTo}
              onChange={(e) => handleChange('replyTo', e.target.value)}
              placeholder="support@yourcompany.com"
              className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
              aria-label="Reply-to address"
            />
          </div>
        </div>

        <div className="bg-white rounded-lg border border-gray-200 p-6 space-y-4">
          <h2 className="text-base font-semibold text-gray-900">SMTP configuration</h2>
          <p className="text-sm text-gray-500">Leave blank to configure SMTP later in Settings.</p>
          <p className="text-xs text-gray-400">
            Credentials are encrypted at rest. The password is write-only and never displayed.
          </p>

          <div className="grid grid-cols-2 gap-4">
            <div className="col-span-2 sm:col-span-1">
              <label htmlFor="smtp-host" className="block text-sm font-medium text-gray-700">
                SMTP host
              </label>
              <input
                id="smtp-host"
                type="text"
                value={form.smtpHost}
                onChange={(e) => handleChange('smtpHost', e.target.value)}
                placeholder="smtp.mailgun.org"
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                aria-label="SMTP host"
              />
            </div>

            <div>
              <label htmlFor="smtp-port" className="block text-sm font-medium text-gray-700">
                Port
              </label>
              <input
                id="smtp-port"
                type="number"
                min={1}
                max={65535}
                value={form.smtpPort}
                onChange={(e) => handleChange('smtpPort', e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                aria-label="SMTP port"
              />
            </div>

            <div>
              <label htmlFor="smtp-user" className="block text-sm font-medium text-gray-700">
                Username
              </label>
              <input
                id="smtp-user"
                type="text"
                value={form.smtpUser}
                onChange={(e) => handleChange('smtpUser', e.target.value)}
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
                aria-label="SMTP username"
              />
            </div>

            <div>
              <label htmlFor="smtp-pass" className="block text-sm font-medium text-gray-700">
                Password
              </label>
              <input
                id="smtp-pass"
                type="password"
                value={form.smtpPass}
                onChange={(e) => handleChange('smtpPass', e.target.value)}
                placeholder="Write-only — never displayed"
                className="mt-1 block w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:border-blue-500 focus:outline-none focus:ring-1 focus:ring-blue-500"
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
              <label htmlFor="smtp-secure" className="text-sm text-gray-700">
                Use TLS/SSL
              </label>
            </div>
          </div>
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        <div className="flex items-center justify-between">
          <Link to="/onboarding/frequency" className="text-sm text-gray-400 hover:text-gray-600">
            ← Back
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-md bg-blue-600 px-4 py-2 text-sm font-medium text-white hover:bg-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-500 focus:ring-offset-2 disabled:opacity-50"
            aria-label="Save email settings and continue"
          >
            {submitting ? 'Saving…' : 'Save & continue'}
          </button>
        </div>
      </form>
    </div>
  );
}
