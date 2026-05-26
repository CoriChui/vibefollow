/**
 * useWizardState — server-side onboarding state, formerly localStorage.
 *
 * Founder bug 2026-05-26: localStorage as the source of truth produced
 * four distinct symptoms (cross-tenant data leak between two founders
 * sharing a browser, rebound onboarding on a new device, stale-pointer
 * "Project not found" after a project deletion, server/client divergence
 * after a direct API edit). This hook now reads/writes the server
 * (`/projects/:id/onboarding-state` + `/onboarding/advance`) and the
 * surface kept the same name to minimise blast radius across the five
 * onboarding step components.
 *
 *   state.highestStep        → server `onboardingCompletedStep`
 *   state.scratch.projectName, .projectTimezone → `project.name/timezone`
 *   state.scratch.homepageUrl                   → `project.homepageUrl`
 *   state.scratch.productFacts                  → `productFacts.facts`
 *   state.scratch.apiKeyToken, .uploadedFiles   → kept in-memory only
 *                                                  (one-time / session-scoped)
 *
 * The hook still exposes `setStep` and `patchScratch` for API
 * compatibility with the existing step components, but `setStep` now
 * fires a POST to the advance endpoint, and `patchScratch` only mutates
 * the in-memory cache (the real persistence happens via each step's
 * existing main write endpoint — `createProject`, `saveProductFacts`,
 * `registerDomain`, etc.).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { ProductFacts } from './onboarding-client';
import {
  advanceOnboarding,
  getOnboardingState,
  isProjectNotFoundError,
  type OnboardingProject,
} from './onboarding-state-client';

export interface WizardUploadedFile {
  filename: string;
  chunksCreated: number;
  ingestedAt: string;
}

export interface WizardScratch {
  /** Project name — server-backed (project.name). */
  projectName?: string;
  /** Timezone — server-backed (project.timezone). */
  projectTimezone?: string;
  /** Homepage URL — server-backed (project.homepageUrl). */
  homepageUrl?: string;
  /** Product facts — server-backed (productFacts.facts). */
  productFacts?: ProductFacts;
  /**
   * One-time API key token shown to the founder in step 4. The backend
   * never returns this again after the create call, so it lives only
   * in-memory for the session — never persisted client- or server-side.
   */
  apiKeyToken?: string;
  /** KB sources uploaded during step 2; mirrors KnowledgeSource rows. */
  uploadedFiles?: WizardUploadedFile[];
}

export interface WizardState {
  highestStep: number;
  scratch: WizardScratch;
  /**
   * Set when the active project is missing or has been deleted server-
   * side. The wizard shell uses this to clear `arm.activeProjectId`
   * and route the founder back to /projects to pick or create.
   */
  projectMissing?: boolean;
}

const DEFAULT_STATE: WizardState = { highestStep: 0, scratch: {} };

export interface UseWizardStateReturn {
  state: WizardState;
  /** Bump `onboardingCompletedStep` server-side. Idempotent. */
  setStep: (step: number) => void;
  /** Merge into the in-memory scratch. Does NOT persist on its own —
   *  the step's main write endpoint persists the underlying fields. */
  patchScratch: (patch: Partial<WizardScratch>) => void;
  /**
   * Back-compat no-op for the legacy localStorage `reset()` that wiped
   * the scratch key. Server-side state has no equivalent — onboarding
   * progress only moves forward — so this is intentionally a no-op.
   * Kept on the surface so the existing tests + a few legacy call sites
   * keep compiling.
   */
  reset: () => void;
  /** Re-fetch state from the server (after a direct API edit, etc.). */
  refetch: () => Promise<void>;
  /** Loading: in-flight GET on mount or refetch. */
  loading: boolean;
}

/**
 * Map the server's onboarding-state response into the scratch-shaped
 * structure the step components read. Keeps the old shape so the
 * step components don't need to be rewritten.
 */
function projectToScratch(
  project: OnboardingProject,
  productFacts: { facts: Record<string, unknown> | null } | null,
): WizardScratch {
  const scratch: WizardScratch = {
    projectName: project.name,
    projectTimezone: project.timezone,
  };
  if (project.homepageUrl) scratch.homepageUrl = project.homepageUrl;
  if (productFacts?.facts != null) {
    scratch.productFacts = productFacts.facts as unknown as ProductFacts;
  }
  return scratch;
}

export function useWizardState(projectId: string): UseWizardStateReturn {
  const [state, setState] = useState<WizardState>(DEFAULT_STATE);
  const [loading, setLoading] = useState(true);
  // Session-scoped scratch fields that don't live on the server
  // (apiKeyToken, uploadedFiles). Held in a ref so refetch doesn't
  // clobber them.
  const sessionScratchRef = useRef<Partial<WizardScratch>>({});
  // Track the latest committed state for use in side-effect callbacks
  // (setStep needs to read the post-update highestStep without going
  // through another render). Useful in React 18 strict-mode where the
  // setState updater is double-invoked.
  const stateRef = useRef<WizardState>(state);
  stateRef.current = state;

  const fetchState = useCallback(async () => {
    if (!projectId) {
      setState(DEFAULT_STATE);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const data = await getOnboardingState(projectId);
      const scratch = projectToScratch(data.project, data.productFacts);
      setState({
        highestStep: data.onboardingCompletedStep,
        scratch: { ...scratch, ...sessionScratchRef.current },
      });
    } catch (err) {
      if (isProjectNotFoundError(err)) {
        // The active-project pointer is stale — surface to the wizard
        // shell which clears the pointer and bounces to /projects.
        setState({ ...DEFAULT_STATE, projectMissing: true });
      } else {
        // Network / 5xx — fall back to the default empty state so the
        // form stays interactive. The step's own save call will surface
        // a real error if the server stays unreachable.
        setState(DEFAULT_STATE);
      }
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void fetchState();
  }, [fetchState]);

  const setStep = useCallback(
    (step: number) => {
      // Read the CURRENT committed highestStep via the ref (not via
      // setState updater) so we have a stable value to gate the
      // network call on. Then update local optimistically + fire the
      // server bump if the step is actually a step forward.
      const prevHighest = stateRef.current.highestStep;
      if (step <= prevHighest) return;
      setState((prev) => ({ ...prev, highestStep: Math.max(prev.highestStep, step) }));
      if (!projectId) return;
      void advanceOnboarding(projectId, step).catch(() => {
        // Failed to persist — the next mount will re-fetch and reflect
        // the server's view. We don't roll back the local state because
        // doing so would block the founder mid-flow.
      });
    },
    [projectId],
  );

  const patchScratch = useCallback((patch: Partial<WizardScratch>) => {
    // Mirror into the session ref so refetch doesn't clobber transient
    // fields (apiKeyToken, uploadedFiles) that don't live server-side.
    sessionScratchRef.current = { ...sessionScratchRef.current, ...patch };
    setState((prev) => ({
      ...prev,
      scratch: { ...prev.scratch, ...patch },
    }));
  }, []);

  const reset = useCallback(() => {
    // Intentional no-op: see UseWizardStateReturn.reset comment.
  }, []);

  return { state, setStep, patchScratch, reset, refetch: fetchState, loading };
}
