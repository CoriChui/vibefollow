import { useEffect, useRef, useState } from 'react';
import { getProjects, updateProjectDetails, type Project } from '@/lib/auth-client';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SettingsSection } from '@/components/settings/settings-section';

/**
 * Assistant-name settings — the founder's display name for the AI
 * revenue manager. Surfaces in the chat-dock placeholder ("Tell {Name}
 * what to do"), email signature, and LLM system prompt persona.
 *
 * Default 'Reese' is enforced at the DB level (NOT NULL with a column
 * default), so this form is never "empty" — it's "currently named X,
 * rename to Y." Blank submissions are treated as no-op.
 *
 * The regex below matches the backend CHECK constraint + DTO validator
 * exactly: letters / digits / spaces / hyphens, must start with letter
 * or digit, 1-32 chars. Founders attempting an invalid name see an
 * inline message before the request fires.
 */

const ASSISTANT_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9 -]{0,31}$/;

export function AssistantNameSection({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<Project | null>(null);
  const [name, setName] = useState<string>('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Timer ref prevents set-state-after-unmount if the component unmounts
  // within the 2500 ms "Saved" window (mirrors the useSectionSave mechanism).
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;
    getProjects()
      .then((rows) => {
        if (cancelled) return;
        const match = rows.find((p) => p.id === projectId) ?? null;
        setProject(match);
        setName(match?.assistantName ?? 'Reese');
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Failed to load project');
      });
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const trimmed = name.trim();
  const isValid = ASSISTANT_NAME_RE.test(trimmed);
  const currentValue = project?.assistantName ?? 'Reese';
  const isDirty = trimmed !== currentValue;

  async function handleSave() {
    if (!isValid) {
      setError('Use 1-32 letters, digits, spaces, or hyphens. Must start with a letter or digit.');
      return;
    }
    setError(null);
    setSaved(false);
    setSaving(true);
    try {
      const updated = await updateProjectDetails(projectId, { assistantName: trimmed });
      setProject(updated);
      setSaved(true);
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
      savedTimerRef.current = setTimeout(() => setSaved(false), 2500);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  }

  return (
    <SettingsSection
      eyebrow="Your AI"
      title="Name your revenue manager"
      description={`Drafts, the chat dock, and email signatures all refer to your AI by this name. The default is "Reese" — change it to whatever fits your brand.`}
      onSave={() => void handleSave()}
      saving={saving}
      dirty={isDirty && isValid}
      saved={saved}
      error={error}
      saveLabel="Save name"
    >
      <div className="flex flex-col gap-3">
        <div>
          <Label htmlFor="assistant-name">Display name</Label>
          <Input
            id="assistant-name"
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              // Editing the name clears the saved confirmation (and its pending timer).
              if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
              setSaved(false);
            }}
            placeholder="Reese"
            maxLength={32}
            aria-invalid={!isValid}
          />
        </div>
        <div className="min-h-[18px] text-[12px] text-charcoal-soft">
          {saved ? (
            <span>your AI is now {trimmed}.</span>
          ) : !error ? (
            <span>
              Preview: <em>Tell {trimmed || 'Reese'} what to do…</em>
            </span>
          ) : null}
        </div>
      </div>
    </SettingsSection>
  );
}
