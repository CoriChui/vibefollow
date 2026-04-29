import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { FrequencyPreset } from '@prisma/client';

export class SmtpDto {
  @IsString()
  host!: string;

  @IsInt()
  @Min(1)
  @Max(65535)
  @Type(() => Number)
  port!: number;

  @IsString()
  user!: string;

  @IsString()
  pass!: string;

  @IsBoolean()
  secure!: boolean;
}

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
  fromAddress?: string;

  @IsEmail()
  @IsOptional()
  replyTo?: string;

  @ValidateNested()
  @Type(() => SmtpDto)
  @IsOptional()
  smtp?: SmtpDto;
}
