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
import { recaptureBrandProfile, getBrandProfile, type BrandVibe } from '@/lib/brand-profile-client';
import { Pill } from '@/components/ui/badge';
import { TemplatePreviewIframe } from './TemplatePreviewIframe';
import { RegenerateTemplatesButton } from './RegenerateTemplatesButton';
import { ComponentSidebar } from './ComponentSidebar';

type Props = {
  projectId: string;
};

export function TemplatesGrid({ projectId }: Props) {
  const [templates, setTemplates] = useState<TemplateListItem[] | null>(null);
  const [error, setError] = useState<Error | null>(null);
  const [settingDefault, setSettingDefault] = useState<string | null>(null);
  const [settingDefaultError, setSettingDefaultError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  // R5: when the brand profile's vibe is `plain` ("Plain letter, no editing"),
  // the cards hide their component-overlay affordances (labels toggle + Edit
  // components button). The chat agent can still mutate the templates via
  // MCP tools; the dashboard surface just removes the builder-first UI.
  const [vibe, setVibe] = useState<BrandVibe | null>(null);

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

  // Fetch the active brand profile once on mount to know the vibe. We don't
  // gate the grid on this — if it fails or 404s, fall through to the default
  // (overlay visible). Independent fetch so a brand-profile failure does not
  // break the templates list.
  useEffect(() => {
    let cancelled = false;
    void getBrandProfile(projectId)
      .then((res) => {
        if (!cancelled && res.active) setVibe(res.active.vibe);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const overlayHidden = vibe === 'plain';

  // Refetch when the chat's Apply button (or any other surface) successfully
  // runs a template-mutating tool. The chat-client emits `arm:tool-applied`
  // after /confirm-execute returns 200; we filter to template tools so an
  // unrelated apply (e.g. an audience action) doesn't trigger a refetch.
  useEffect(() => {
    const handler = (e: Event) => {
      const detail = (e as CustomEvent<{ toolName?: string }>).detail;
      const toolName = detail?.toolName;
      if (
        toolName === 'af_apply_component_change' ||
        toolName === 'af_set_default_template' ||
        toolName === 'af_pregenerate_templates'
      ) {
        fetchTemplates();
      }
    };
    window.addEventListener('arm:tool-applied', handler);
    return () => window.removeEventListener('arm:tool-applied', handler);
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
    return <EmptyTemplatesCallout projectId={projectId} onCaptureStarted={fetchTemplates} />;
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
            projectId={projectId}
            template={template}
            isSettingDefault={settingDefault === template.id}
            onSetDefault={() => {
              void handleSetDefault(template.id);
            }}
            onCompositionChanged={fetchTemplates}
            overlayHidden={overlayHidden}
          />
        ))}
      </div>
    </div>
  );
}

// ── Empty-templates callout — kicks brand capture directly ───────────────────

function EmptyTemplatesCallout({
  projectId,
  onCaptureStarted,
}: {
  projectId: string;
  onCaptureStarted: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleCapture(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      // No url param — backend falls back to the project's onboarding URL or
      // the most recent auto-captured profile in history.
      await recaptureBrandProfile(projectId, {});
      // Brand capture is async — pre-generate fires after capture completes.
      // Give the founder a hint and let them refresh / wait. The brand-profile
      // section polls and will swap to the populated view when ready.
      onCaptureStarted();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start brand capture');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3">
      <p className="text-[13px] text-charcoal-soft">
        No templates yet — they appear automatically once your brand profile is captured.
      </p>
      <button
        type="button"
        onClick={() => {
          void handleCapture();
        }}
        disabled={busy}
        className="rounded-pill bg-charcoal text-cream px-4 py-1.5 text-[12px] font-medium font-sans hover:bg-charcoal/85 disabled:opacity-50 disabled:cursor-not-allowed"
        aria-label="Capture brand now"
        data-testid="capture-brand-now"
      >
        {busy ? 'Starting capture…' : 'Capture brand now'}
      </button>
      {busy && (
        <p className="text-[11px] text-charcoal-soft">
          Capture takes ~30s. Templates regenerate automatically when it completes.
        </p>
      )}
      {error && (
        <p className="text-xs text-rust" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

// ── Template card ─────────────────────────────────────────────────────────────

type CardProps = {
  projectId: string;
  template: TemplateListItem;
  isSettingDefault: boolean;
  onSetDefault: () => void;
  /** Called after the component sidebar successfully mutates the composition,
   *  so the parent re-fetches the rendered preview. */
  onCompositionChanged: () => void;
  /** R5: when true (vibe='plain'), hides the component-overlay affordances
   *  — the "Labels" toggle and the "Edit components" button. The card still
   *  renders the iframe preview and "Set as default" button. */
  overlayHidden: boolean;
};

function TemplateCard({
  projectId,
  template,
  isSettingDefault,
  onSetDefault,
  onCompositionChanged,
  overlayHidden,
}: CardProps) {
  const [editorOpen, setEditorOpen] = useState(false);
  // R5: when overlayHidden, the labels toggle is gone so default to off too —
  // there's no UI to turn them back on within the card.
  const [showLabels, setShowLabels] = useState(!overlayHidden);
  return (
    <div
      className="rounded-card border-[1.5px] border-line bg-paper overflow-hidden flex flex-col"
      aria-label={`Template: ${template.name}`}
    >
      {/* Preview iframe */}
      <div className="flex-1 overflow-hidden relative">
        <TemplatePreviewIframe
          html={template.latestVersion.html}
          title={template.name}
          showLabels={showLabels}
        />
        {!overlayHidden && (
          <button
            type="button"
            onClick={() => setShowLabels((v) => !v)}
            aria-pressed={showLabels}
            aria-label="Toggle component labels"
            className="absolute top-2 right-2 rounded-pill bg-charcoal/85 text-cream px-2.5 py-1 text-[10px] font-mono uppercase tracking-[0.1em] hover:bg-charcoal transition-colors"
          >
            {showLabels ? '✓ Labels' : 'Labels'}
          </button>
        )}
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

        <div className="flex items-center gap-2 shrink-0">
          {!overlayHidden && (
            <button
              type="button"
              onClick={() => setEditorOpen(true)}
              className="rounded-pill border-[1.5px] border-charcoal px-2.5 py-1 text-xs font-medium font-sans text-charcoal hover:bg-charcoal hover:text-cream transition-colors"
              aria-label={`Edit components of ${template.name}`}
            >
              Edit components
            </button>
          )}

          <button
            type="button"
            onClick={onSetDefault}
            disabled={template.isDefault || isSettingDefault}
            className="rounded-pill border-[1.5px] border-charcoal px-2.5 py-1 text-xs font-medium font-sans text-charcoal hover:bg-charcoal hover:text-cream disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
            aria-label={`Set ${template.name} as default`}
          >
            {isSettingDefault ? 'Setting…' : 'Set as default'}
          </button>
        </div>
      </div>

      {/* ComponentSidebar is still mounted (it persists when editorOpen
          toggles, and we never open it in plain-letter mode). When
          overlayHidden, editorOpen stays false forever, so the sidebar
          stays closed and inert. */}
      <ComponentSidebar
        projectId={projectId}
        templateId={template.id}
        templateName={template.name}
        open={editorOpen}
        onOpenChange={setEditorOpen}
        onCompositionChanged={onCompositionChanged}
      />
    </div>
  );
}
