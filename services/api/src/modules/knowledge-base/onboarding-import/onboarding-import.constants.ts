/** Job name constant shared between the service (enqueue) and the processor (dispatch). */
export const ONBOARDING_IMPORT_JOB_NAME = 'onboarding-auto-import' as const;

export type OnboardingImportJob = {
  projectId: string;
  homepageUrl: string;
  founderId: string;
};
