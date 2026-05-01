import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { createProject, getProjects } from '@/lib/auth-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const TIMEZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin'];
  }
})();

export function Step1Project() {
  const navigate = useNavigate();

  const TEMP_PROJECT_ID = '__new__';
  const existingProjectId = localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '';
  const scratchKey = existingProjectId || TEMP_PROJECT_ID;
  const { state, patchScratch, setStep } = useWizardState(scratchKey);

  const [name, setName] = useState(state.scratch.projectName ?? '');
  const [timezone, setTimezone] = useState(state.scratch.projectTimezone ?? 'UTC');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Fallback: if we have an existing project but no scratch yet (e.g. project
  // was created in an older session that didn't seed wizard state), fetch the
  // project from the server and populate the form so the founder doesn't see
  // an empty input next to a "Project already created" hint.
  useEffect(() => {
    if (!existingProjectId) return;
    if (state.scratch.projectName) return;
    let cancelled = false;
    getProjects()
      .then((projects) => {
        if (cancelled) return;
        const found = projects.find((p) => p.id === existingProjectId);
        if (!found) return;
        setName(found.name);
        setTimezone(found.timezone);
        patchScratch({ projectName: found.name, projectTimezone: found.timezone });
      })
      .catch(() => {
        // Silent — the form remains editable; submitting will still advance
        // the founder past this step without re-creating the project.
      });
    return () => {
      cancelled = true;
    };
  }, [existingProjectId, state.scratch.projectName, patchScratch]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    setSubmitting(true);

    try {
      if (existingProjectId) {
        setStep(1);
        await navigate('/onboarding/site-read');
        return;
      }

      const project = await createProject({ name: name.trim(), timezone });

      localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);

      const rawKey = `arm.onboarding.${project.id}`;
      const initial = {
        highestStep: 1,
        scratch: { projectName: project.name, projectTimezone: project.timezone },
      };
      localStorage.setItem(rawKey, JSON.stringify(initial));

      patchScratch({ projectName: project.name, projectTimezone: project.timezone });
      setStep(1);

      await navigate('/onboarding/site-read');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/projects" label="Projects" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 01 / 08 — Project
      </Eyebrow>
      <h2 className="font-serif font-black text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        What are we sending <em className="font-fraunces-display-soft italic text-orange">for?</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-12 max-w-[540px]">
        We&apos;ll personalize every email with this — make it the name your customers already know.
      </p>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Create project form"
      >
        <div>
          <label htmlFor="project-name" className="block text-sm font-medium text-charcoal mb-1">
            Project name
          </label>
          <input
            id="project-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My SaaS"
            readOnly={!!existingProjectId}
            className={[
              'block w-full rounded-card border px-3 py-2 text-sm bg-paper focus:outline-none focus:ring-1 focus:ring-orange',
              existingProjectId
                ? 'border-line text-charcoal-soft cursor-not-allowed'
                : 'border-charcoal',
            ].join(' ')}
            aria-label="Project name"
          />
        </div>

        <div>
          <label
            htmlFor="project-timezone"
            className="block text-sm font-medium text-charcoal mb-1"
          >
            Timezone
          </label>
          <select
            id="project-timezone"
            value={timezone}
            onChange={(e) => setTimezone(e.target.value)}
            disabled={!!existingProjectId}
            className={[
              'block w-full rounded-card border px-3 py-2 text-sm bg-paper focus:outline-none focus:ring-1 focus:ring-orange',
              existingProjectId
                ? 'border-line text-charcoal-soft cursor-not-allowed'
                : 'border-charcoal',
            ].join(' ')}
            aria-label="Project timezone"
          >
            {TIMEZONES.map((tz) => (
              <option key={tz} value={tz}>
                {tz}
              </option>
            ))}
          </select>
        </div>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        {existingProjectId && (
          <p className="text-xs text-charcoal-soft">
            ✓ Project already created. Edit the name later in Settings.
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={1} total={8} />
          <div className="ml-auto">
            <Button
              variant="orange"
              type="submit"
              disabled={submitting}
              aria-label="Create project and continue"
            >
              {submitting
                ? 'Creating…'
                : existingProjectId
                  ? 'Save & continue →'
                  : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
