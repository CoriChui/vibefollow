import { IsArray, IsEnum, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';
import { TriggerRule } from '@prisma/client';

export class DemoEventDto {
  @IsString()
  key!: string;

  @IsString()
  label!: string;

  @IsEnum(TriggerRule)
  triggerRule!: TriggerRule;
}

export class DemoProductContextDto {
  @IsString()
  productName!: string;

  @IsString()
  oneLiner!: string;

  @IsString()
  audience!: string;

  @IsArray()
  @IsString({ each: true })
  keyActions!: string[];

  @IsString()
  domain!: string;
}

export class DemoGenerateDto {
  @IsString()
  demoSessionId!: string;

  @ValidateNested()
  @Type(() => DemoEventDto)
  event!: DemoEventDto;

  @ValidateNested()
  @Type(() => DemoProductContextDto)
  productContext!: DemoProductContextDto;
}
