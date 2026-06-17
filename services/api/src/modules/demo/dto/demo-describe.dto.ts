import { IsString, IsUrl, MaxLength } from 'class-validator';

export class DemoDescribeDto {
  @IsUrl({ require_protocol: true })
  productUrl!: string;

  @IsString()
  @MaxLength(280)
  description!: string;
}
