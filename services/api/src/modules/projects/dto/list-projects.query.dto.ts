import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';

export class ListProjectsQueryDto {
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
  limit: number = 20;
}
