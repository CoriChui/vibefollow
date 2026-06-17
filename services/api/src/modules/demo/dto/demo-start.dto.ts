import { IsEmail, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';

export class DemoStartDto {
  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  name?: string;

  @IsUrl({ require_protocol: true })
  productUrl!: string;

  @IsOptional()
  utm?: Record<string, unknown>;
}
