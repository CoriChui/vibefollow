import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { Observable } from 'rxjs';
import { map } from 'rxjs/operators';

interface PaginatedResult {
  items: unknown[];
  total: number;
  offset: number;
  limit: number;
}

interface EnvelopedResult {
  data: unknown;
  meta?: Record<string, unknown>;
}

function isPaginatedResult(value: unknown): value is PaginatedResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'items' in value &&
    'total' in value &&
    'offset' in value &&
    'limit' in value &&
    Array.isArray((value as PaginatedResult).items)
  );
}

function isAlreadyEnveloped(value: unknown): value is EnvelopedResult {
  return typeof value === 'object' && value !== null && 'data' in value;
}

@Injectable()
export class EnvelopeInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler): Observable<EnvelopedResult> {
    return next.handle().pipe(
      map((value: unknown) => {
        if (isAlreadyEnveloped(value)) {
          return value;
        }
        if (isPaginatedResult(value)) {
          return {
            data: value.items,
            meta: {
              pagination: {
                total: value.total,
                offset: value.offset,
                limit: value.limit,
              },
            },
          };
        }
        return { data: value };
      }),
    );
  }
}
