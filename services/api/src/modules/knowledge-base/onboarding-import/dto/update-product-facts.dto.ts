import { IsArray, IsOptional, IsString, MinLength, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class TariffDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsString()
  @IsOptional()
  price?: string;

  @IsString()
  @MinLength(1)
  summary!: string;
}

export class FeatureDto {
  @IsString()
  @MinLength(1)
  name!: string;

  @IsString()
  @MinLength(1)
  summary!: string;
}

export class UpdateProductFactsDto {
  @IsString()
  @MinLength(1)
  product_name!: string;

  @IsString()
  @MinLength(1)
  value_prop!: string;

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => TariffDto)
  tariffs!: TariffDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => FeatureDto)
  features!: FeatureDto[];
}
