import { HttpException, HttpStatus, ArgumentsHost } from '@nestjs/common';
import { ZodError } from 'zod';
import { HttpErrorFilter } from './http-error.filter.js';

interface MockResponseBody {
  errors: { code: string; message: string; field?: string }[];
}

function makeHost(onJson: (body: MockResponseBody) => void): ArgumentsHost {
  return {
    switchToHttp: () => ({
      getResponse: () => ({
        status: (_code: number) => ({
          json: (body: MockResponseBody) => onJson(body),
        }),
      }),
    }),
  } as unknown as ArgumentsHost;
}

describe('HttpErrorFilter', () => {
  let filter: HttpErrorFilter;

  beforeEach(() => {
    filter = new HttpErrorFilter();
  });

  it('handles HttpException with string message', () => {
    let captured: MockResponseBody | undefined;
    const host = makeHost((b) => {
      captured = b;
    });
    filter.catch(new HttpException('Not found', HttpStatus.NOT_FOUND), host);
    expect(captured?.errors[0].message).toBe('Not found');
  });

  it('handles HttpException with array message (class-validator)', () => {
    let captured: MockResponseBody | undefined;
    const host = makeHost((b) => {
      captured = b;
    });
    const exception = new HttpException(
      { statusCode: 400, message: ['email must be an email', 'name should not be empty'] },
      HttpStatus.BAD_REQUEST,
    );
    filter.catch(exception, host);
    expect(captured?.errors).toHaveLength(2);
    expect(captured?.errors[0].message).toBe('email must be an email');
    expect(captured?.errors[1].message).toBe('name should not be empty');
  });

  it('handles ZodError with 400 status', () => {
    let captured: MockResponseBody | undefined;
    const host = makeHost((b) => {
      captured = b;
    });
    const zodErr = new ZodError([
      {
        code: 'invalid_type',
        path: ['email'],
        message: 'Expected string, received number',
        expected: 'string',
        received: 'number',
      },
    ]);
    filter.catch(zodErr, host);
    expect(captured?.errors[0].code).toBe('invalid_type');
    expect(captured?.errors[0].field).toBe('email');
  });

  it('passes through pre-formatted { errors } envelope from guards/services', () => {
    let captured: MockResponseBody | undefined;
    const host = makeHost((b) => {
      captured = b;
    });
    const exception = new HttpException(
      { errors: [{ code: 'unauthorized', message: 'Bearer API key required.' }] },
      HttpStatus.UNAUTHORIZED,
    );
    filter.catch(exception, host);
    expect(captured?.errors[0].code).toBe('unauthorized');
    expect(captured?.errors[0].message).toBe('Bearer API key required.');
  });

  it('handles unknown Error with 500 internal_error', () => {
    let captured: MockResponseBody | undefined;
    const host = makeHost((b) => {
      captured = b;
    });
    filter.catch(new Error('something went wrong'), host);
    expect(captured?.errors[0].code).toBe('internal_error');
  });
});
