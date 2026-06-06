import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { createProject, getProjects, updateProjectDetails } from '@/lib/auth-client';
import { autoImportProductFacts } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { TimezoneCombobox } from '@/components/ui/timezone-combobox';
import { DotsLoader } from '@/components/icons/dots-loader';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

const IMPORT_CAPTIONS = [
  'Reading your homepage…',
  'Skimming the hero…',
  'Finding pricing…',
  'Pulling features…',
  'Almost there…',
];

const TIMEZONES: string[] = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return ['UTC', 'America/New_York', 'America/Los_Angeles', 'Europe/London', 'Europe/Berlin'];
  }
})();

/**
 * Step 1 of the 5-step onboarding flow — collects project name + timezone +
 * homepage URL on a single screen. On submit:
 *   1. Creates the project (or no-ops if one already exists for this session)
 *   2. Kicks off `autoImportProductFacts` against the homepage URL
 *   3. Navigates to step 2 (knowledge base)
 *
 * Founders who don't have a crawlable public site can skip the import — we'll
 * still create the project; the AI suggester later falls back to KB-only context.
 */
/**
 * Reads the browser's resolved IANA timezone (e.g. 'Asia/Tashkent',
 * 'America/Los_Angeles'). The combobox accepts arbitrary IANA zone names,
 * so the value flows through even if it's not in the suggested list.
 * Falls back to 'UTC' on the rare browsers / contexts that don't expose
 * the resolved options. Pure helper; no side effects.
 */
function resolveBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.length > 0 ? tz : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function Step1Project() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const TEMP_PROJECT_ID = '__new__';
  // When the founder clicks "Create project" on /projects we route here with
  // `?new=1`. That signals an explicit additional-project creation: ignore
  // whatever's in ACTIVE_PROJECT_KEY (the dashboard's currently-selected
  // project) so the form doesn't pre-fill from a sibling project.
  //
  // We also wipe the TEMP_PROJECT_ID scratch key BEFORE the useWizardState
  // hook reads it — otherwise leftover scratch from a previous successful
  // create (e.g. the founder's first project) re-hydrates the form. The
  // useState initialisers below read state.scratch.* on first render, so
  // the clear must happen synchronously at module-evaluation time, not in
  // an effect.
  const isCreatingNew = searchParams.get('new') === '1';
  if (isCreatingNew && typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`arm.onboarding.${TEMP_PROJECT_ID}`);
    } catch {
      // Storage quota / private mode — non-fatal; the form just won't auto-clear.
    }
  }
  const existingProjectId = isCreatingNew ? '' : (localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '');
  const scratchKey = existingProjectId || TEMP_PROJECT_ID;
  const { state, patchScratch, setStep } = useWizardState(scratchKey);

  const [name, setName] = useState(isCreatingNew ? '' : (state.scratch.projectName ?? ''));
  // Seed the timezone from the browser instead of bare 'UTC'. The browser's
  // resolved zone is correct ~99% of the time; founders previously had to
  // hunt-and-peck through the combobox before they could continue, which
  // looked like the form was incomplete. Falls back to UTC if the browser
  // refuses to expose its zone (private-mode + some embedded contexts).
  const [timezone, setTimezone] = useState(
    isCreatingNew
      ? resolveBrowserTimezone()
      : (state.scratch.projectTimezone ?? resolveBrowserTimezone()),
  );
  const [url, setUrl] = useState(isCreatingNew ? '' : (state.scratch.homepageUrl ?? ''));
  const [submitting, setSubmitting] = useState(false);
  const [phase, setPhase] = useState<'idle' | 'creating' | 'crawling'>('idle');
  const [captionIndex, setCaptionIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  // Set when auto-import failed for the current URL. Keeps the founder on
  // this step so the warning is actually visible (navigating away on failure
  // meant the message was never seen), and flips the primary button to an
  // explicit "Continue anyway". Cleared when the URL is edited.
  const [importFailed, setImportFailed] = useState(false);

  // Hydrate name/timezone from server when re-entering with an existing project
  // but no scratch state — same fallback the legacy step-1 had.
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
        // Silent — form remains editable.
      });
    return () => {
      cancelled = true;
    };
  }, [existingProjectId, state.scratch.projectName, patchScratch]);

  // Cycle the loading caption every ~2.5s while crawling.
  useEffect(() => {
    if (phase !== 'crawling') {
      setCaptionIndex(0);
      return;
    }
    const id = setInterval(() => {
      setCaptionIndex((i) => Math.min(i + 1, IMPORT_CAPTIONS.length - 1));
    }, 2500);
    return () => clearInterval(id);
  }, [phase]);

  /**
   * Accept bare domains ("startclaw.ai") in addition to full URLs. The browser's
   * native type=url validation requires a protocol; founders shouldn't have to
   * know that. Prepend https:// when missing.
   */
  function normalizeUrl(raw: string): string {
    const trimmed = raw.trim();
    if (!trimmed) return '';
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return `https://${trimmed}`;
  }

  async function ensureProjectId(): Promise<string> {
    if (existingProjectId) {
      // Founder bug 2026-05-26: name + timezone used to be hard-locked
      // here, forcing the founder to leave onboarding and edit them in
      // Settings (which most never discover). Apply the patch in-place
      // when either changed since hydration, then return the existing
      // project id so the rest of the flow continues unchanged.
      const nameChanged =
        name.trim().length > 0 && name.trim() !== (state.scratch.projectName ?? '');
      const tzChanged =
        timezone.trim().length > 0 && timezone !== (state.scratch.projectTimezone ?? '');
      const normalized = normalizeUrl(url);
      const urlChanged = normalized.length > 0 && normalized !== (state.scratch.homepageUrl ?? '');
      if (nameChanged || tzChanged || urlChanged) {
        try {
          const updated = await updateProjectDetails(existingProjectId, {
            ...(nameChanged ? { name: name.trim() } : {}),
            ...(tzChanged ? { timezone } : {}),
            ...(urlChanged ? { homepageUrl: normalized } : {}),
          });
          patchScratch({
            projectName: updated.name,
            projectTimezone: updated.timezone,
            ...(updated.homepageUrl ? { homepageUrl: updated.homepageUrl } : {}),
          });
        } catch (err) {
          // Surface the failure but don't block the founder from
          // advancing — the existing project is still valid.
          setError(
            err instanceof Error
              ? `Couldn't save project details: ${err.message}`
              : 'Couldn’t save project details.',
          );
        }
      }
      return existingProjectId;
    }
    setPhase('creating');
    const project = await createProject({ name: name.trim(), timezone });
    localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
    // Migrate the TEMP scratch (where step-1 has been writing since mount)
    // into the new project's scratch key. Otherwise downstream patchScratch
    // calls in THIS handler (homepageUrl + productFacts from auto-import)
    // would land under TEMP and step-2 reads under the new project id,
    // missing the auto-imported facts even though they wrote to the API.
    const tempKey = `arm.onboarding.${TEMP_PROJECT_ID}`;
    const projectKey = `arm.onboarding.${project.id}`;
    let migrated: Record<string, unknown> = {
      highestStep: 1,
      scratch: { projectName: project.name, projectTimezone: project.timezone },
    };
    try {
      const raw = localStorage.getItem(tempKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          highestStep?: number;
          scratch?: Record<string, unknown>;
        };
        migrated = {
          highestStep: Math.max(1, parsed.highestStep ?? 0),
          scratch: {
            ...(parsed.scratch ?? {}),
            projectName: project.name,
            projectTimezone: project.timezone,
          },
        };
      }
    } catch {
      // Malformed temp scratch — fall through with the seed `migrated` above.
    }
    localStorage.setItem(projectKey, JSON.stringify(migrated));
    localStorage.removeItem(tempKey);

    // Persist the homepage URL server-side as part of the same step 1
    // commit so it survives reloads + cross-device sign-ins. Only fires
    // if the founder actually entered something (skipped/empty stays null).
    const normalized = normalizeUrl(url);
    if (normalized) {
      try {
        await updateProjectDetails(project.id, { homepageUrl: normalized });
      } catch {
        // Non-fatal — the project still exists; the URL just isn't
        // server-pinned. Auto-import still runs from the local `url`.
      }
    }

    patchScratch({
      projectName: project.name,
      projectTimezone: project.timezone,
      ...(normalized ? { homepageUrl: normalized } : {}),
    });
    return project.id;
  }

  /**
   * Writes a partial scratch update directly to the new project's
   * localStorage key. Needed because after `ensureProjectId()` the bound
   * `patchScratch` still writes to TEMP_PROJECT_ID (closure captured the
   * old scratchKey). Step 3 reads from the new project's key — without
   * this, `homepageUrl` is lost across the project-create boundary and
   * the DNS step shows an empty domain field.
   *
   * Reads + writes the same shape `useWizardState` uses so the in-memory
   * state hydrated on next mount stays consistent.
   */
  function patchScratchForProject(projectId: string, partial: Record<string, unknown>): void {
    const key = `arm.onboarding.${projectId}`;
    try {
      const raw = localStorage.getItem(key);
      const parsed = raw
        ? (JSON.parse(raw) as { highestStep?: number; scratch?: Record<string, unknown> })
        : null;
      const next = {
        highestStep: Math.max(1, parsed?.highestStep ?? 1),
        scratch: { ...(parsed?.scratch ?? {}), ...partial },
      };
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // Storage failure is non-fatal — the founder can re-enter the
      // domain on step 3 if it doesn't pre-fill.
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    const normalized = normalizeUrl(url);
    if (!normalized) {
      setError('Enter your homepage URL — or click "Skip site import" if there isn\'t one.');
      return;
    }
    setError(null);
    setSubmitting(true);

    try {
      const projectId = await ensureProjectId();

      // Second submit after a failed import with the same URL = the founder
      // chose "Continue anyway". Record the URL and advance without retrying.
      if (importFailed) {
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
        setStep(1);
        await navigate('/onboarding/reveal');
        return;
      }

      setPhase('crawling');
      try {
        const facts = await autoImportProductFacts(projectId, normalized);
        patchScratch({ homepageUrl: normalized, productFacts: facts });
        patchScratchForProject(projectId, { homepageUrl: normalized, productFacts: facts });
      } catch (err) {
        // Non-fatal for the flow, but KEEP the founder on this step so the
        // warning is actually seen — previously we navigated to the reveal
        // step immediately, the message was lost, and the founder watched
        // skeleton cards spin forever with no idea their site wasn't read.
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
        setImportFailed(true);
        setError(
          err instanceof Error
            ? `We couldn't read ${normalized.replace(/^https?:\/\//, '')} — check the URL and try again, or continue anyway and add knowledge base docs on the next step. (${err.message})`
            : 'Auto-import failed. Check the URL and try again, or continue anyway and add knowledge manually.',
        );
        return;
      }

      setStep(1);
      await navigate('/onboarding/reveal');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
      setPhase('idle');
    }
  }

  async function handleSkipImport() {
    if (!name.trim()) {
      setError('Project name is required.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const projectId = await ensureProjectId();
      const normalized = normalizeUrl(url);
      patchScratch({ homepageUrl: normalized });
      patchScratchForProject(projectId, { homepageUrl: normalized });
      setStep(1);
      await navigate('/onboarding/reveal');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
      setPhase('idle');
    }
  }

  if (phase === 'crawling') {
    return (
      <div>
        <div className="mb-8">
          <WizardBackLink to="/projects" label="Projects" />
        </div>
        <Eyebrow tone="rust" prefix="arrow" className="mb-3">
          Step 01 / 05 — Project
        </Eyebrow>
        <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
          Reading <em className="font-fraunces-display-soft italic text-orange">your site…</em>
        </h2>
        <div
          className="flex flex-col items-center text-center py-10"
          role="status"
          aria-live="polite"
        >
          <DotsLoader size={14} className="mb-8" aria-label="Reading homepage" />
          <p
            key={captionIndex}
            className="font-serif text-[22px] text-charcoal [font-variation-settings:'opsz'_22,'SOFT'_30] motion-safe:animate-in motion-safe:fade-in motion-safe:duration-500"
          >
            {IMPORT_CAPTIONS[captionIndex]}
          </p>
          <p className="mt-3 text-[12px] font-mono uppercase tracking-[0.18em] text-charcoal-soft">
            Reading {normalizeUrl(url).replace(/^https?:\/\//, '')}
          </p>
        </div>
        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={1} total={5} />
        </footer>
      </div>
    );
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/projects" label="Projects" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 01 / 05 — Project
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        What are we sending <em className="font-fraunces-display-soft italic text-orange">for?</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-10 max-w-[540px]">
        Tell us the product name and where to look — we&apos;ll ground the AI in your real
        positioning so every email reads like you wrote it.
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
          <Input
            id="project-name"
            type="text"
            required
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="My SaaS"
            autoComplete="organization"
            className="h-11 md:h-10"
            aria-label="Project name"
          />
        </div>

        <div>
          <label htmlFor="homepage-url" className="block text-sm font-medium text-charcoal mb-1">
            Homepage URL
          </label>
          <Input
            id="homepage-url"
            type="text"
            inputMode="url"
            autoCapitalize="off"
            autoCorrect="off"
            autoComplete="url"
            spellCheck={false}
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              // Editing the URL invalidates the previous failure — next
              // submit should retry the import, not skip it.
              if (importFailed) {
                setImportFailed(false);
                setError(null);
              }
            }}
            placeholder="yourproduct.com"
            className="h-11 md:h-10"
            aria-label="Homepage URL"
          />
        </div>

        <div>
          <label
            htmlFor="project-timezone"
            className="block text-sm font-medium text-charcoal mb-1"
          >
            Timezone
          </label>
          <TimezoneCombobox
            id="project-timezone"
            value={timezone}
            onChange={setTimezone}
            options={TIMEZONES}
            ariaLabel="Project timezone"
            placeholder="Search timezones (e.g. Tashkent, New_York)"
          />
        </div>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        {existingProjectId && (
          <p className="text-xs text-charcoal-soft">
            ✓ Project already created. Editing the name or timezone here saves the change in place.
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={1} total={5} />
          <div className="ml-auto flex gap-3 items-center">
            <button
              type="button"
              onClick={() => {
                void handleSkipImport();
              }}
              disabled={submitting}
              className="text-sm text-charcoal-soft hover:text-charcoal underline disabled:opacity-50"
              aria-label="Skip site import"
            >
              No public site →
            </button>
            <Button
              variant="orange"
              size="touch"
              type="submit"
              disabled={submitting}
              aria-label="Create project and continue"
            >
              {submitting ? 'Creating…' : importFailed ? 'Continue anyway →' : 'Save & continue →'}
            </Button>
          </div>
        </footer>
      </form>
    </div>
  );
}
