/**
 * TemplatesGrid — lists project templates as preview cards with set-default action.
 *
 * State:
 *   templates: TemplateListItem[] | null  (null = loading)
 *   error: Error | null
 *
 * Effects:
 *   On mount: GET /api/projects/:id/templates → setState.
 *
 * Cards:
 *   Each card renders a sandboxed TemplatePreviewIframe, the template name,
 *   a "Default" badge if isDefault, and a "Set as default" button.
 *
 * Empty state:
 *   "No templates yet — they appear after your brand profile is captured."
 *   + link to #brand-profile anchor.
 *
 * No React Query, no zustand — matches existing apps/web idiom.
 */

import { useEffect, useState } from 'react';
import { listTemplates, setDefaultTemplate, type TemplateListItem } from '@/lib/api/templates';
import { Pill } from '@/components/ui/badge';
import { TemplatePreviewIframe } from './TemplatePreviewIframe';
import { RegenerateTemplatesButton } from './RegenerateTemplatesButton';

type Props = {
  projectId: string;
};

export function TemplatesGrid({ projectId }: Props) {
  const [templates, setTemplates] = useState<TemplateListItem[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [settingDefault, setSettingDefault] = useState<string | null>(null);
  const [settingDefaultError, setSettingDefaultError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  function fetchTemplates() {
    let cancelled = false;
    void listTemplates(projectId)
      .then((res) => {
        if (!cancelled) setTemplates(res.data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err : new Error(String(err)));
      });
    return () => {
      cancelled = true;
    };
  }

  useEffect(() => {
    const cancel = fetchTemplates();
    return cancel;
  }, [projectId]);

  async function handleSetDefault(templateId: string) {
    setSettingDefaultError(null);
    setSuccessMessage(null);
    setSettingDefault(templateId);
    try {
      await setDefaultTemplate(projectId, templateId);
      setSuccessMessage('Default template updated.');
      // Refetch the list to reflect the updated isDefault flags.
      const res = await listTemplates(projectId);
      setTemplates(res.data);
    } catch (err) {
      setSettingDefaultError(err instanceof Error ? err.message : 'Failed to set default');
    } finally {
      setSettingDefault(null);
    }
  }

  // ── Error state ──────────────────────────────────────────────────────────────

  if (error) {
    return (
      <div className="space-y-3">
        <p className="text-sm text-rust" role="alert">
          Failed to load templates. {error.message}
        </p>
        <button
          type="button"
          onClick={fetchTemplates}
          className="font-mono text-[11px] uppercase tracking-[0.12em] text-teal-deep hover:opacity-70"
          aria-label="Retry loading templates"
        >
          Retry
        </button>
      </div>
    );
  }

  // ── Loading state ────────────────────────────────────────────────────────────

  if (templates === null) {
    return (
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '1.5rem',
        }}
        aria-label="Templates loading"
      >
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-card border-[1.5px] border-line bg-cream-warm animate-pulse"
            style={{ height: '680px' }}
            aria-hidden="true"
          />
        ))}
      </div>
    );
  }

  // ── Empty state ──────────────────────────────────────────────────────────────

  if (templates.length === 0) {
    return (
      <div className="space-y-3">
        <p className="text-[13px] text-charcoal-soft">
          No templates yet — they appear after your brand profile is captured.
        </p>
        <a
          href="#brand-profile"
          className="font-mono text-[11px] uppercase tracking-[0.12em] text-teal-deep hover:opacity-70"
          aria-label="Capture brand now"
        >
          Capture brand now →
        </a>
      </div>
    );
  }

  // ── Template grid ────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">
      {/* Header row */}
      <div className="flex items-center justify-between gap-4">
        <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-charcoal-soft">
          {templates.length} template{templates.length !== 1 ? 's' : ''}
        </p>
        <RegenerateTemplatesButton
          projectId={projectId}
          currentCount={templates.length}
          onRegenerated={fetchTemplates}
        />
      </div>

      {/* Success toast */}
      {successMessage && (
        <p className="text-sm text-teal-deep font-mono" role="status">
          {successMessage}
        </p>
      )}

      {/* Error from set-default */}
      {settingDefaultError && (
        <p className="text-sm text-rust" role="alert">
          {settingDefaultError}
        </p>
      )}

      {/* Cards grid */}
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))',
          gap: '1.5rem',
        }}
        aria-label="Templates grid"
      >
        {templates.map((template) => (
          <TemplateCard
            key={template.id}
            template={template}
            isSettingDefault={settingDefault === template.id}
            onSetDefault={() => {
              void handleSetDefault(template.id);
            }}
          />
        ))}
      </div>
    </div>
  );
}

// ── Template card ─────────────────────────────────────────────────────────────

type CardProps = {
  template: TemplateListItem;
  isSettingDefault: boolean;
  onSetDefault: () => void;
};

function TemplateCard({ template, isSettingDefault, onSetDefault }: CardProps) {
  return (
    <div
      className="rounded-card border-[1.5px] border-line bg-paper overflow-hidden flex flex-col"
      aria-label={`Template: ${template.name}`}
    >
      {/* Preview iframe */}
      <div className="flex-1 overflow-hidden">
        <TemplatePreviewIframe html={template.latestVersion.html} title={template.name} />
      </div>

      {/* Card footer */}
      <div className="px-4 py-3 border-t-[1.5px] border-line flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 min-w-0">
          <p className="font-mono text-[12px] text-charcoal truncate" title={template.name}>
            {template.name}
          </p>
          {template.isDefault && (
            <Pill variant="approved" aria-label="Default template">
              Default
            </Pill>
          )}
        </div>

        <button
          type="button"
          onClick={onSetDefault}
          disabled={template.isDefault || isSettingDefault}
          className="shrink-0 rounded-pill border-[1.5px] border-charcoal px-2.5 py-1 text-xs font-medium font-sans text-charcoal hover:bg-charcoal hover:text-cream disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
          aria-label={`Set ${template.name} as default`}
        >
          {isSettingDefault ? 'Setting…' : 'Set as default'}
        </button>
      </div>
    </div>
  );
}
