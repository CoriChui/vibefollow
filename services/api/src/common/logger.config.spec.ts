import pino from 'pino';
import { Writable } from 'stream';
import { getLoggerConfig } from './logger.config.js';

function captureLog(logFn: (logger: pino.Logger) => void): Record<string, unknown> {
  let captured = '';
  const stream = new Writable({
    write(chunk: Buffer, _enc, cb) {
      captured += chunk.toString();
      cb();
    },
  });

  const config = getLoggerConfig();
  const pinoHttpConfig = config.pinoHttp as pino.LoggerOptions;
  const logger = pino({ ...pinoHttpConfig, level: 'trace' }, stream);
  logFn(logger);
  return JSON.parse(captured.trim()) as Record<string, unknown>;
}

const REDACTED = '[REDACTED]';

describe('logger redaction paths', () => {
  it('redacts password at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ password: 'secret123' }, 'test');
    });
    expect(result['password']).toBe(REDACTED);
  });

  it('redacts smtp_password at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ smtp_password: 'smtp-pass' }, 'test');
    });
    expect(result['smtp_password']).toBe(REDACTED);
  });

  it('redacts api_key at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ api_key: 'ak-123' }, 'test');
    });
    expect(result['api_key']).toBe(REDACTED);
  });

  it('redacts secret at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ secret: 'my-secret' }, 'test');
    });
    expect(result['secret']).toBe(REDACTED);
  });

  it('redacts token at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ token: 'bearer-token' }, 'test');
    });
    expect(result['token']).toBe(REDACTED);
  });

  it('redacts nested password field via wildcard', () => {
    const result = captureLog((logger) => {
      logger.info({ user: { password: 'secret' } }, 'test');
    });
    const user = result['user'] as Record<string, unknown>;
    expect(user['password']).toBe(REDACTED);
  });

  it('redacts recipient_email at top level', () => {
    const result = captureLog((logger) => {
      logger.info({ recipient_email: 'test@example.com' }, 'test');
    });
    expect(result['recipient_email']).toBe(REDACTED);
  });
});
