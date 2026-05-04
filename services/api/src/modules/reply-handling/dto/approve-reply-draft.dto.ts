import { IsOptional, IsString, MaxLength } from 'class-validator';

export class ApproveReplyDraftDto {
  @IsOptional()
  @IsString()
  @MaxLength(998)
  subjectOverride?: string;
}
