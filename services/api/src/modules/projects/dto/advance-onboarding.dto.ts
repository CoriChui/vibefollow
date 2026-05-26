import { IsInt, Max, Min } from 'class-validator';

/**
 * POST /api/projects/:id/onboarding/advance — bump the project's
 * `onboardingCompletedStep` to MAX(current, toStep). Idempotent; never
 * regresses. Called by the SPA wizard after each step's main write
 * succeeds, so refreshing or coming back from another device routes
 * the founder to the correct resume point.
 */
export class AdvanceOnboardingDto {
  @IsInt()
  @Min(0)
  @Max(5)
  toStep!: number;
}
