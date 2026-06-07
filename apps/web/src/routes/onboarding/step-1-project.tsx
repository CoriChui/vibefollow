import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { createProject, getProjects, updateProjectDetails } from '@/lib/auth-client';
import { startAutoImport } from '@/lib/onboarding-client';
import { useWizardState } from '@/lib/use-wizard-state';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { StepDots, WizardBackLink } from './_wizard-shell';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

// Known two-part TLDs (ccTLD combos) where the registrable label is the
// third-from-the-end: co.uk, com.au, co.nz, org.uk, net.au, etc. Module
// scope so it isn't rebuilt on every keystroke that re-runs deriveProjectName.
const TWO_PART_TLDS = new Set([
  'co.uk',
  'co.nz',
  'co.in',
  'co.jp',
  'co.za',
  'com.au',
  'com.br',
  'com.mx',
  'net.au',
  'org.uk',
  'org.au',
  'gov.uk',
]);

/**
 * Reads the browser's resolved IANA timezone (e.g. 'Asia/Tashkent',
 * 'America/Los_Angeles'). Falls back to 'UTC' on the rare browsers /
 * contexts that don't expose the resolved options. Pure helper; no side
 * effects. Not shown in the UI — timezone is editable in Settings.
 */
function resolveBrowserTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return typeof tz === 'string' && tz.length > 0 ? tz : 'UTC';
  } catch {
    return 'UTC';
  }
}

/**
 * Derives a human-readable project name from a URL or bare domain.
 *
 * Rules:
 *   - Strip scheme (https://, http://)
 *   - Strip leading www.
 *   - For multi-label hosts (subdomains), use the registrable label
 *     (second-to-last label before a known ccTLD combo, or the second-to-last
 *     label in general for simple TLDs).  e.g. app.foo.io → "Foo"
 *   - Drop the TLD
 *   - Capitalize first letter
 *   - IP addresses and localhost → return raw host as fallback
 *   - Empty / whitespace → ''
 *
 * Exported for unit testing.
 */
export function deriveProjectName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  // Normalize to a full URL for reliable parsing
  let normalized = trimmed;
  if (!/^https?:\/\//i.test(normalized)) {
    normalized = `https://${normalized}`;
  }

  let hostname: string;
  try {
    hostname = new URL(normalized).hostname;
  } catch {
    return '';
  }

  if (!hostname) return '';

  // IP address fallback (IPv4 simple check)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return hostname;

  // localhost or single-label fallback
  if (!hostname.includes('.')) return hostname;

  // Strip leading www.
  const withoutWww = hostname.replace(/^www\./i, '');

  const parts = withoutWww.split('.');

  let registrableLabel: string;

  if (parts.length >= 3) {
    const potentialTwoPartTld = `${parts[parts.length - 2]}.${parts[parts.length - 1]}`;
    if (TWO_PART_TLDS.has(potentialTwoPartTld)) {
      // e.g. subdomain.example.co.uk → parts[-3] is the registrable label
      registrableLabel = parts[parts.length - 3] ?? parts[0];
    } else {
      // e.g. app.foo.io → parts[-2] is "foo", parts[-1] is "io"
      registrableLabel = parts[parts.length - 2];
    }
  } else {
    // e.g. example.com → parts[0] is "example"
    registrableLabel = parts[0];
  }

  if (!registrableLabel) return hostname;

  // Capitalize first letter
  return registrableLabel.charAt(0).toUpperCase() + registrableLabel.slice(1);
}

/**
 * Step 1 of the 2-step onboarding flow — URL-first project creation.
 *
 * The homepage URL is the lead field. The project name is auto-derived
 * from the URL host (strip scheme/www/TLD, capitalize) and shown as a
 * pre-filled, editable secondary input. Once the founder edits the name
 * manually, URL changes stop overwriting it (nameTouched flag).
 *
 * Timezone is detected silently from the browser and fed to project
 * creation — it is NOT shown on this screen (editable in Settings).
 *
 * On submit:
 *   1. Creates the project (or no-ops if one already exists for this session)
 *   2. Fires `startAutoImport` (fast — returns 202 immediately)
 *   3. Navigates to /onboarding/reveal right away (the reveal is the progress surface)
 *
 * Founders who don't have a crawlable public site can skip the import — we'll
 * still create the project; name is required in that path.
 */
export function Step1Project() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const TEMP_PROJECT_ID = '__new__';
  // When the founder clicks "Create project" on /projects we route here with
  // `?new=1`. That signals an explicit additional-project creation: ignore
  // whatever's in ACTIVE_PROJECT_KEY (the dashboard's currently-selected
  // project) so the form doesn't pre-fill from a sibling project.
  const isCreatingNew = searchParams.get('new') === '1';
  if (isCreatingNew && typeof window !== 'undefined') {
    try {
      window.localStorage.removeItem(`arm.onboarding.${TEMP_PROJECT_ID}`);
    } catch {
      // Storage quota / private mode — non-fatal.
    }
  }
  const existingProjectId = isCreatingNew ? '' : (localStorage.getItem(ACTIVE_PROJECT_KEY) ?? '');
  const scratchKey = existingProjectId || TEMP_PROJECT_ID;
  const { state, patchScratch, setStep } = useWizardState(scratchKey);

  const timezone = resolveBrowserTimezone();

  const [url, setUrl] = useState(isCreatingNew ? '' : (state.scratch.homepageUrl ?? ''));
  // nameTouched: set to true the first time the founder manually edits the
  // name input, permanently stopping URL-driven auto-sync. A name saved in a
  // prior session (scratch.projectName) counts as already-chosen, so seed it
  // true on re-entry — otherwise retyping the URL would clobber the founder's
  // earlier choice.
  const [nameTouched, setNameTouched] = useState(
    () => Boolean(state.scratch.projectName) && !isCreatingNew,
  );
  // Seed name from scratch if re-entering; otherwise derive from URL.
  const [name, setName] = useState(() => {
    if (isCreatingNew) return '';
    const scratchName = state.scratch.projectName as string | undefined;
    if (scratchName) return scratchName;
    const scratchUrl = state.scratch.homepageUrl as string | undefined;
    return scratchUrl ? deriveProjectName(scratchUrl) : '';
  });

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when auto-import failed for the current URL. Keeps the founder on
  // this step so the warning is actually visible, and flips the primary
  // button to an explicit "Continue anyway". Cleared when the URL is edited.
  const [importFailed, setImportFailed] = useState(false);

  // Hydrate name from server when re-entering with an existing project
  // but no scratch state.
  useEffect(() => {
    if (!existingProjectId) return;
    if (state.scratch.projectName) return;
    let cancelled = false;
    getProjects()
      .then((projects) => {
        if (cancelled) return;
        const found = projects.find((p) => p.id === existingProjectId);
        if (!found) return;
        if (!nameTouched) {
          setName(found.name);
        }
        patchScratch({ projectName: found.name, projectTimezone: found.timezone });
      })
      .catch(() => {
        // Silent — form remains editable.
      });
    return () => {
      cancelled = true;
    };
  }, [existingProjectId, state.scratch.projectName, patchScratch, nameTouched]);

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

  /**
   * Handle URL input change: update URL state and, if the name hasn't been
   * manually touched, auto-derive and update the name.
   */
  function handleUrlChange(newUrl: string): void {
    setUrl(newUrl);
    if (!nameTouched) {
      setName(deriveProjectName(newUrl));
    }
    if (importFailed) {
      setImportFailed(false);
      setError(null);
    }
  }

  /**
   * Handle name input change: update name and flag nameTouched so URL
   * changes no longer overwrite the name.
   */
  function handleNameChange(newName: string): void {
    setName(newName);
    setNameTouched(true);
  }

  async function ensureProjectId(): Promise<string> {
    if (existingProjectId) {
      const nameChanged =
        name.trim().length > 0 && name.trim() !== (state.scratch.projectName ?? '');
      const normalized = normalizeUrl(url);
      const urlChanged = normalized.length > 0 && normalized !== (state.scratch.homepageUrl ?? '');
      if (nameChanged || urlChanged) {
        try {
          const updated = await updateProjectDetails(existingProjectId, {
            ...(nameChanged ? { name: name.trim() } : {}),
            ...(urlChanged ? { homepageUrl: normalized } : {}),
          });
          patchScratch({
            projectName: updated.name,
            projectTimezone: updated.timezone,
            ...(updated.homepageUrl ? { homepageUrl: updated.homepageUrl } : {}),
          });
        } catch (err) {
          setError(
            err instanceof Error
              ? `Couldn't save project details: ${err.message}`
              : "Couldn't save project details.",
          );
        }
      }
      return existingProjectId;
    }
    const project = await createProject({ name: name.trim(), timezone });
    localStorage.setItem(ACTIVE_PROJECT_KEY, project.id);
    // Migrate the TEMP scratch into the new project's scratch key.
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

    // Persist the homepage URL server-side as part of the same step 1 commit.
    const normalized = normalizeUrl(url);
    if (normalized) {
      try {
        await updateProjectDetails(project.id, { homepageUrl: normalized });
      } catch {
        // Non-fatal — the project still exists.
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
   * `patchScratch` still writes to TEMP_PROJECT_ID.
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
      // Storage failure is non-fatal.
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      // Reachable now that clearing the URL auto-clears an auto-derived name.
      // Surface it instead of silently no-opping the submit.
      setError('Project name is required.');
      return;
    }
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

      try {
        await startAutoImport(projectId, normalized);
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
      } catch (err) {
        patchScratch({ homepageUrl: normalized });
        patchScratchForProject(projectId, { homepageUrl: normalized });
        setImportFailed(true);
        setError(
          err instanceof Error
            ? `We couldn't start reading ${normalized.replace(/^https?:\/\//, '')} — try again, or continue anyway and add knowledge base docs later. (${err.message})`
            : 'Import failed to start. Try again, or continue anyway.',
        );
        return;
      }

      setStep(1);
      await navigate('/onboarding/reveal');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setSubmitting(false);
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
    }
  }

  return (
    <div>
      <div className="mb-8">
        <WizardBackLink to="/projects" label="Projects" />
      </div>
      <Eyebrow tone="rust" prefix="arrow" className="mb-3">
        Step 01 / 02 — Project
      </Eyebrow>
      <h2 className="font-serif font-black text-[32px] sm:text-[42px] leading-none tracking-tight mt-3 mb-3 font-fraunces-display">
        What do you <em className="font-fraunces-display-soft italic text-orange">sell?</em>
      </h2>
      <p className="text-charcoal-soft text-base mb-10 max-w-[540px]">
        Drop your URL and we&apos;ll read your product — so every email sounds like you wrote it.
      </p>

      <form
        onSubmit={(e) => {
          void handleSubmit(e);
        }}
        className="space-y-4"
        aria-label="Create project form"
      >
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
              handleUrlChange(e.target.value);
            }}
            placeholder="yourproduct.com"
            className="h-11 md:h-10"
            aria-label="Homepage URL"
          />
        </div>

        <div>
          <label htmlFor="project-name" className="block text-sm font-medium text-charcoal mb-1">
            Project name
          </label>
          <Input
            id="project-name"
            type="text"
            value={name}
            onChange={(e) => {
              handleNameChange(e.target.value);
            }}
            placeholder="My SaaS"
            autoComplete="organization"
            className="h-11 md:h-10"
            aria-label="Project name"
          />
        </div>

        {error && (
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        )}

        {existingProjectId && (
          <p className="text-xs text-charcoal-soft">
            ✓ Project already created. Editing the name or URL here saves the change in place.
          </p>
        )}

        <footer className="flex items-center pt-6 mt-8 border-t-[1.5px] border-line">
          <StepDots current={1} total={2} />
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
