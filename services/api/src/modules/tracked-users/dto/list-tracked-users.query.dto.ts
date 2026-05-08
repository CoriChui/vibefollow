import { IsEnum, IsInt, IsOptional, IsString, IsUUID, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { LifecycleStage } from '@prisma/client';

export class ListTrackedUsersQueryDto {
  @IsEnum(LifecycleStage)
  @IsOptional()
  lifecycleStage?: LifecycleStage;

  // Filter the list to members of the supplied audience. Composed via
  // AudiencesService.applyAudienceToWhere — same predicate AND-merge the
  // trigger engine uses, so chip-filtered results match what audience
  // membership computes server-side.
  @IsUUID()
  @IsOptional()
  audienceId?: string;

  @IsInt()
  @Min(0)
  @Type(() => Number)
  @IsOptional()
  offset: number = 0;

  @IsInt()
  @Min(1)
  @Max(200)
  @Type(() => Number)
  @IsOptional()
  limit: number = 50;

  @IsString()
  @IsOptional()
  search?: string;
}
