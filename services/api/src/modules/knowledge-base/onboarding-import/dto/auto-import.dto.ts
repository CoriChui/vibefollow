import { IsUrl } from 'class-validator';

export class AutoImportDto {
  @IsUrl({ require_tld: true, require_protocol: true })
  homepageUrl!: string;
}
