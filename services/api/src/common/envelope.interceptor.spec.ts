import { ExecutionContext, CallHandler } from '@nestjs/common';
import { of } from 'rxjs';
import { EnvelopeInterceptor } from './envelope.interceptor.js';

function makeCallHandler(value: unknown): CallHandler {
  return { handle: () => of(value) };
}

const mockCtx = {} as ExecutionContext;

describe('EnvelopeInterceptor', () => {
  let interceptor: EnvelopeInterceptor;

  beforeEach(() => {
    interceptor = new EnvelopeInterceptor();
  });

  it('passes through already-enveloped { data } shape', (done) => {
    const input = { data: { id: 1 }, meta: { pagination: { total: 1, offset: 0, limit: 10 } } };
    interceptor.intercept(mockCtx, makeCallHandler(input)).subscribe((result) => {
      expect(result).toEqual(input);
      done();
    });
  });

  it('wraps a single object in { data }', (done) => {
    const input = { id: 1, name: 'test' };
    interceptor.intercept(mockCtx, makeCallHandler(input)).subscribe((result) => {
      expect(result).toEqual({ data: input });
      done();
    });
  });

  it('wraps an array in { data }', (done) => {
    const input = [{ id: 1 }, { id: 2 }];
    interceptor.intercept(mockCtx, makeCallHandler(input)).subscribe((result) => {
      expect(result).toEqual({ data: input });
      done();
    });
  });

  it('transforms paginated shape { items, total, offset, limit } to envelope', (done) => {
    const input = { items: [{ id: 1 }], total: 50, offset: 0, limit: 10 };
    interceptor.intercept(mockCtx, makeCallHandler(input)).subscribe((result) => {
      expect(result).toEqual({
        data: [{ id: 1 }],
        meta: { pagination: { total: 50, offset: 0, limit: 10 } },
      });
      done();
    });
  });
});
