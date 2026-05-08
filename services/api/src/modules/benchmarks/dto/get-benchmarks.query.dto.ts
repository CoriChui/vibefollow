import { IsIn, IsOptional } from 'class-validator';

export class GetBenchmarksQueryDto {
  @IsOptional()
  @IsIn(['mtd', '7d', '30d', '90d'])
  range?: 'mtd' | '7d' | '30d' | '90d';
}
