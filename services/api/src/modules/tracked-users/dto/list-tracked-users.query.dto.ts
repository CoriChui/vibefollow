import { IsEnum, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { LifecycleStage } from '@prisma/client';

export class ListTrackedUsersQueryDto {
  @IsEnum(LifecycleStage)
  @IsOptional()
  lifecycleStage?: LifecycleStage;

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
