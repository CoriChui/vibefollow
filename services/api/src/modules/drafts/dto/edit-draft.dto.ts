import { IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class EditDraftDto {
  @IsString()
  @MaxLength(50)
  @IsOptional()
  subject?: string;

  @IsString()
  @IsOptional()
  bodyHtml?: string;

  @IsString()
  @IsOptional()
  bodyText?: string;

  @IsString()
  @IsOptional()
  ctaText?: string;

  @IsUrl()
  @IsOptional()
  ctaUrl?: string;
}
