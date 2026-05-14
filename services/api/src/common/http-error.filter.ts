import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Response } from 'express';
import { ZodError } from 'zod';

interface ErrorItem {
  code: string;
  message: string;
  field?: string;
}

interface ErrorResponse {
  errors: ErrorItem[];
}

function isErrorItem(value: unknown): value is ErrorItem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as Record<string, unknown>)['code'] === 'string' &&
    typeof (value as Record<string, unknown>)['message'] === 'string'
  );
}

function extractHttpErrors(exceptionResponse: string | object): ErrorItem[] {
  if (typeof exceptionResponse === 'string') {
    return [{ code: 'http_error', message: exceptionResponse }];
  }

  const body = exceptionResponse as Record<string, unknown>;

  // Support pre-formatted { errors: [{code, message, field?}] } responses from guards/services
  const errors = body['errors'];
  if (Array.isArray(errors) && errors.length > 0 && isErrorItem(errors[0])) {
    return errors as ErrorItem[];
  }

  const message = body['message'];

  if (Array.isArray(message)) {
    return (message as string[]).map((msg) => {
      const field = msg.split(' ')[0];
      return { code: 'validation_error', message: msg, field };
    });
  }

  if (typeof message === 'string') {
    return [{ code: 'http_error', message }];
  }

  return [{ code: 'http_error', message: 'Unknown error' }];
}

@Catch()
@Injectable()
export class HttpErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger(HttpErrorFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();

    let status = 500;
    let errors: ErrorItem[];

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      errors = extractHttpErrors(exception.getResponse());
    } else if (exception instanceof ZodError) {
      status = 400;
      errors = exception.issues.map((issue) => ({
        code: issue.code,
        message: issue.message,
        field: issue.path.join('.') || undefined,
      }));
    } else {
      // Surface the real error so debugging unhandled 500s doesn't require
      // attaching a debugger. The previous `{ type: typeof exception }` log
      // was useless — every error reduced to `{ type: 'object' }` and the
      // real cause stayed invisible. Stack is captured when present.
      const message =
        exception instanceof Error
          ? exception.message
          : typeof exception === 'string'
            ? exception
            : 'non-Error thrown';
      const stack = exception instanceof Error ? exception.stack : undefined;
      this.logger.error({ err: exception, message, stack }, 'Unhandled exception');
      errors = [{ code: 'internal_error', message: 'An unexpected error occurred' }];
    }

    const body: ErrorResponse = { errors };
    response.status(status).json(body);
  }
}
