import { IsBoolean, IsEmail, IsEnum, IsInt, IsOptional, Max, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { FrequencyPreset } from '@prisma/client';

export class UpdateSettingsDto {
  @IsEnum(FrequencyPreset)
  @IsOptional()
  frequencyPreset?: FrequencyPreset;

  @IsInt()
  @Min(1)
  @Max(72)
  @Type(() => Number)
  @IsOptional()
  deadlineHours?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @Type(() => Number)
  @IsOptional()
  quietHoursStart?: number;

  @IsInt()
  @Min(0)
  @Max(23)
  @Type(() => Number)
  @IsOptional()
  quietHoursEnd?: number;

  @IsBoolean()
  @IsOptional()
  autoSendEnabled?: boolean;

  @IsEmail()
  @IsOptional()
  replyTo?: string;
}
