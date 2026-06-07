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
          'req.body.restrictedKey',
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
          // Domain-specific PII. `traits` is attacker-controllable (customer's
          // public /v1/events ingest) AND can contain email/name/identifiers —
          // redact the whole object. `to` (Postmark message recipient) is
          // synonymous with `recipient_email` and used in the email-sender
          // structured logs. `rawText` is the full LLM body; we already
          // truncate at the call site but keep a backstop.
          'traits',
          '*.traits',
          'traits.email',
          'recipient_email',
          'to',
          '*.to',
          'rawText',
          '*.rawText',
          'smtp_credentials_encrypted',
        ],
        censor: '[REDACTED]',
      },
    },
  };
}
