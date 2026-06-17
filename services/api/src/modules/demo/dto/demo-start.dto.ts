import { IsEmail, IsOptional, IsUrl } from 'class-validator';

export class DemoStartDto {
  @IsEmail()
  email!: string;

  @IsUrl({ require_protocol: true })
  productUrl!: string;

  @IsOptional()
  utm?: Record<string, unknown>;
}
