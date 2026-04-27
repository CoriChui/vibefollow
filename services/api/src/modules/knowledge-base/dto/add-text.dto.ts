import { IsString, MinLength, MaxLength } from 'class-validator';

export class AddTextDto {
  @IsString()
  @MinLength(1)
  @MaxLength(500)
  title!: string;

  @IsString()
  @MinLength(1)
  content!: string;
}
