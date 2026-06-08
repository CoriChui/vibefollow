import { IsEnum, IsIn, IsInt } from 'class-validator';
import { DraftStatus, TriggerRule } from '@prisma/client';

const ALLOWED_HOURS = [1, 2, 3, 4, 8, 24] as const;

/** Selector for a cohort-wide bulk action over an implicit cluster. */
export class BulkClusterActionDto {
  /** The triggerRule the cluster groups (e.g. "onboarding_stall"). */
  @IsEnum(TriggerRule)
  triggerRule!: TriggerRule;

  /** The exact draft status the cluster represents (= the active queue tab). */
  @IsEnum(DraftStatus)
  status!: DraftStatus;
}

export class BulkClusterPostponeDto extends BulkClusterActionDto {
  @IsInt()
  @IsIn(ALLOWED_HOURS)
  hours!: number;
}
