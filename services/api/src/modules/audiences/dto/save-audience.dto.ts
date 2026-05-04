import { IsNotEmpty, IsObject, IsString, MaxLength, MinLength } from 'class-validator';

export class SaveAudienceDto {
  @IsString()
  @IsNotEmpty()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsObject()
  predicateJson!: Record<string, unknown>;
}
