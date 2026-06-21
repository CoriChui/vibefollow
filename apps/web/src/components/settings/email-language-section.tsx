import { useState } from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { SettingsSection } from '@/components/settings/settings-section';
import { useSettings, useUpdateSettings } from '@/lib/hooks/settings';

/**
 * Email language settings — the BCP-47 language every outbound email is
 * written in (subject, preheader, greeting, body, CTA, signature).
 *
 * The value is auto-detected from the brand content at onboarding and
 * written into `settings.language`; this section lets the founder override
 * it. Selecting a language saves immediately via `useUpdateSettings` —
 * no separate Save button, matching the inline-select pattern elsewhere.
 *
 * `settings.language` is nullable; the server falls back to `en`, so the
 * displayed value defaults to `en` when unset.
 */

const LANGUAGES: ReadonlyArray<{ label: string; code: string }> = [
  { label: 'English', code: 'en' },
  { label: 'Русский', code: 'ru' },
  { label: 'Español', code: 'es' },
  { label: 'Deutsch', code: 'de' },
  { label: 'Français', code: 'fr' },
  { label: 'Português', code: 'pt' },
  { label: 'Italiano', code: 'it' },
  { label: 'Polski', code: 'pl' },
  { label: 'Українська', code: 'uk' },
  { label: '中文', code: 'zh' },
  { label: '日本語', code: 'ja' },
];

export function EmailLanguageSection({ projectId }: { projectId: string }) {
  const settingsQuery = useSettings(projectId);
  const mutation = useUpdateSettings(projectId);
  const [error, setError] = useState<string | null>(null);

  const current = settingsQuery.data?.language ?? 'en';

  function handleChange(code: string) {
    setError(null);
    mutation.mutate(
      { language: code },
      {
        onError: (err) => {
          setError(err instanceof Error ? err.message : 'Save failed');
        },
      },
    );
  }

  return (
    <SettingsSection
      eyebrow="Email language"
      title="Language your emails are written in"
      description="Every email — subject, greeting, and body — is generated in this language."
    >
      <div className="flex flex-col gap-2 max-w-sm">
        <Label htmlFor="email-language">Language</Label>
        <Select value={current} onValueChange={handleChange} disabled={mutation.isPending}>
          <SelectTrigger id="email-language" aria-label="Email language">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LANGUAGES.map(({ label, code }) => (
              <SelectItem key={code} value={code}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <p className="mt-1 text-[12px] text-charcoal-soft">
          Emails (subject, greeting, body) are written in this language. Auto-detected from your
          site; change it anytime.
        </p>
        {error && (
          <p className="text-[12px] text-rust" role="alert">
            {error}
          </p>
        )}
      </div>
    </SettingsSection>
  );
}
