import { IsOptional, Matches } from 'class-validator';

export class GetUsageQueryDto {
  /** Optional calendar month in YYYY-MM format. Defaults to the current month in the project's timezone. */
  @IsOptional()
  @Matches(/^\d{4}-(?:0[1-9]|1[0-2])$/, {
    message: 'yearMonth must be in YYYY-MM format (e.g. 2026-04)',
  })
  yearMonth?: string;
}
