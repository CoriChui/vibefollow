import { useCallback, useEffect, useState } from 'react';
import type { ProductFacts } from './onboarding-client';

const STORAGE_KEY_PREFIX = 'arm.onboarding.';

export interface WizardUploadedFile {
  filename: string;
  chunksCreated: number;
  ingestedAt: string;
}

export interface WizardScratch {
  /** Name of the project — entered in step 1 */
  projectName?: string;
  /** Timezone — entered in step 1 */
  projectTimezone?: string;
  /** Homepage URL — entered in step 2 */
  homepageUrl?: string;
  /** Auto-imported (and possibly edited) product facts */
  productFacts?: ProductFacts;
  /** API key token shown in step 7 — wiped after confirmed copy */
  apiKeyToken?: string;
  /** Documents uploaded during step 3 — persisted so the list survives refresh */
  uploadedFiles?: WizardUploadedFile[];
}

export interface WizardState {
  /** Highest step index the user has reached (1-based, 0 = not started) */
  highestStep: number;
  scratch: WizardScratch;
}

const DEFAULT_STATE: WizardState = {
  highestStep: 0,
  scratch: {},
};

function storageKey(projectId: string): string {
  return `${STORAGE_KEY_PREFIX}${projectId}`;
}

function readState(projectId: string): WizardState {
  try {
    const raw = localStorage.getItem(storageKey(projectId));
    if (!raw) return { ...DEFAULT_STATE };
    const parsed = JSON.parse(raw) as Partial<WizardState>;
    return {
      highestStep: typeof parsed.highestStep === 'number' ? parsed.highestStep : 0,
      scratch: typeof parsed.scratch === 'object' && parsed.scratch !== null ? parsed.scratch : {},
    };
  } catch {
    return { ...DEFAULT_STATE };
  }
}

function writeState(projectId: string, state: WizardState): void {
  localStorage.setItem(storageKey(projectId), JSON.stringify(state));
}

export interface UseWizardStateReturn {
  state: WizardState;
  /** Advance (or record) the highest reached step */
  setStep: (step: number) => void;
  /** Merge partial scratch data into the persisted scratch */
  patchScratch: (patch: Partial<WizardScratch>) => void;
  /** Clear all wizard state for this project */
  reset: () => void;
}

export function useWizardState(projectId: string): UseWizardStateReturn {
  const [state, setState] = useState<WizardState>(() => readState(projectId));

  // Re-read from localStorage whenever projectId changes (e.g. navigation)
  useEffect(() => {
    setState(readState(projectId));
  }, [projectId]);

  const setStep = useCallback(
    (step: number) => {
      setState((prev) => {
        const next: WizardState = {
          ...prev,
          highestStep: Math.max(prev.highestStep, step),
        };
        writeState(projectId, next);
        return next;
      });
    },
    [projectId],
  );

  const patchScratch = useCallback(
    (patch: Partial<WizardScratch>) => {
      setState((prev) => {
        const next: WizardState = {
          ...prev,
          scratch: { ...prev.scratch, ...patch },
        };
        writeState(projectId, next);
        return next;
      });
    },
    [projectId],
  );

  const reset = useCallback(() => {
    const next: WizardState = { ...DEFAULT_STATE };
    localStorage.removeItem(storageKey(projectId));
    setState(next);
  }, [projectId]);

  return { state, setStep, patchScratch, reset };
}
