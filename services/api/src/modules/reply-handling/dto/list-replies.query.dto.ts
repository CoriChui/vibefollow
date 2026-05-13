import { IsEnum, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { ReplyTone, ReplyIntent } from '@prisma/client';

export class ListRepliesQueryDto {
  @IsEnum(ReplyTone)
  @IsOptional()
  tone?: ReplyTone;

  @IsEnum(ReplyIntent)
  @IsOptional()
  intent?: ReplyIntent;

  /**
   * Case-insensitive substring match against fromEmail / subject / bodyText.
   * Capped at 200 chars so a paste-bomb can't blow up the Prisma query.
   */
  @IsString()
  @MaxLength(200)
  @IsOptional()
  search?: string;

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
