import { IsBoolean } from 'class-validator';

export class UpdateUiModeDto {
  @IsBoolean()
  chatFirstUiMode!: boolean;
}
