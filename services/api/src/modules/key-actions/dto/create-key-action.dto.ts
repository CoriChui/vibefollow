import {
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  MinLength,
  ArrayMinSize,
} from 'class-validator';

// snake_case canon, matching Mixpanel/Segment/Amplitude event-name conventions:
//   - 2-80 chars
//   - first char must be lowercase a-z
//   - subsequent chars: lowercase a-z, digits 0-9, underscore
// Rejects whitespace, special chars, Unicode look-alikes, mixed case, leading digits.
export const EVENT_NAME_REGEX = /^[a-z][a-z0-9_]{1,79}$/;

export class CreateKeyActionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsArray()
  @ArrayMinSize(1)
  @IsString({ each: true })
  @Matches(EVENT_NAME_REGEX, {
    each: true,
    message:
      'eventNames must be lowercase snake_case, 2-80 chars, start with a letter (e.g. "first_booking_made")',
  })
  eventNames!: string[];

  @IsInt()
  @Min(1)
  @IsOptional()
  requiredCount?: number;

  @IsInt()
  @Min(0)
  @IsOptional()
  weight?: number;

  @IsInt()
  @Min(0)
  @IsOptional()
  position?: number;

  @IsBoolean()
  @IsOptional()
  isConversion?: boolean;
}
