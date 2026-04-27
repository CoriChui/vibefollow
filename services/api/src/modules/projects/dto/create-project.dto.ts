import { IsString, MinLength, MaxLength, Validate, ValidatorConstraint } from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';
import { IANAZone } from 'luxon';

@ValidatorConstraint({ name: 'IsIanaZone', async: false })
class IsIanaZoneConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return typeof value === 'string' && IANAZone.isValidZone(value);
  }

  defaultMessage(): string {
    return 'Timezone must be a valid IANA zone (e.g. UTC, America/New_York)';
  }
}

export class CreateProjectDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @Validate(IsIanaZoneConstraint)
  timezone!: string;
}
