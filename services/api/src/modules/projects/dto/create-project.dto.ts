import {
  IsString,
  Matches,
  MinLength,
  MaxLength,
  Validate,
  ValidatorConstraint,
} from 'class-validator';
import type { ValidatorConstraintInterface } from 'class-validator';
import { Transform } from 'class-transformer';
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
  // Trim whitespace before validation so " " / "  acme  " coerce to the
  // founder's actual intent. Without the trim, a whitespace-only name passes
  // @MinLength(1) and the project becomes effectively unidentifiable in the
  // picker, settings, and chat tools.
  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  // Reject HTML/script tags, backticks, and control characters. The DB is
  // safe (Prisma parameterised queries), but the name is rendered across
  // multiple UI surfaces, baked into the From: slug, and resolved by name
  // in the chat tool registry. Easier to forbid the metacharacters than to
  // audit every render path. The C0 control-char range is intentional —
  // disable the no-control-regex rule locally.
  // eslint-disable-next-line no-control-regex
  @Matches(/^[^<>`\x00-\x1f]+$/u, {
    message: 'Project name cannot contain HTML/script characters (< > `) or control characters',
  })
  name!: string;

  @Validate(IsIanaZoneConstraint)
  timezone!: string;
}
