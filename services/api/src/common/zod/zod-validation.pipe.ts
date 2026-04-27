import { ArgumentMetadata, BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { ZodError, ZodSchema } from 'zod';

@Injectable()
export class ZodValidationPipe implements PipeTransform {
  constructor(private readonly schema: ZodSchema) {}

  transform(value: unknown, _metadata: ArgumentMetadata): unknown {
    const result = this.schema.safeParse(value);
    if (!result.success) {
      const issues = (result.error as ZodError).issues.map((i) => ({
        code: 'validation',
        message: i.message,
        field: i.path.join('.') || undefined,
      }));
      throw new BadRequestException({ errors: issues });
    }
    return result.data;
  }
}
