import { Params } from 'nestjs-pino';

export function getLoggerConfig(): Params {
  const isTest = process.env.NODE_ENV === 'test';

  return {
    pinoHttp: {
      level: isTest ? 'silent' : (process.env.LOG_LEVEL ?? 'info'),
      redact: {
        paths: [
          // HTTP request credentials
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body.password',
          'req.body.smtp_password',
          'req.body.api_key',
          // Top-level sensitive fields
          'password',
          'smtp_password',
          'api_key',
          'secret',
          'token',
          // Nested sensitive fields (one level deep wildcard)
          '*.password',
          '*.smtp_password',
          '*.api_key',
          '*.secret',
          '*.token',
          // Domain-specific PII
          'traits.email',
          'recipient_email',
          'smtp_credentials_encrypted',
        ],
        censor: '[REDACTED]',
      },
    },
  };
}
