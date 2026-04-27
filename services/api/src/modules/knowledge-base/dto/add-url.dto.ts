import { IsUrl } from 'class-validator';

export class AddUrlDto {
  @IsUrl({ require_tld: true, require_protocol: true })
  url!: string;
}
