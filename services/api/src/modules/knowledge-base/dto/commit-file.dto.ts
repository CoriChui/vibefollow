import { IsArray, IsString, ArrayMinSize } from 'class-validator';

export class CommitFileDto {
  @IsString()
  extractionId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  selectedSectionIds!: string[];
}
