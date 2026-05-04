import { IsString, MaxLength, MinLength } from 'class-validator';

export class EditReplyDraftDto {
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  bodyText!: string;
}
