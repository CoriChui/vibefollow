import { IsIn, IsInt } from 'class-validator';

const ALLOWED_HOURS = [1, 2, 3, 4, 8, 24] as const;

export class PostponeDraftDto {
  @IsInt()
  @IsIn(ALLOWED_HOURS)
  hours!: number;
}
