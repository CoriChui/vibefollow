import { IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { DraftStatus } from '@prisma/client';

export class ListDraftsQueryDto {
  @IsEnum(DraftStatus)
  @IsOptional()
  status?: DraftStatus;

  @IsInt()
  @Min(0)
  @Type(() => Number)
  @IsOptional()
  offset: number = 0;

  @IsInt()
  @Min(1)
  @Max(100)
  @Type(() => Number)
  @IsOptional()
  limit: number = 50;
}
