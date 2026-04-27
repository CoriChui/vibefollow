import { IsString, MinLength, MaxLength } from 'class-validator';

export class IssueApiKeyDto {
  @IsString()
  @MinLength(1)
  @MaxLength(64)
  name!: string;
}
