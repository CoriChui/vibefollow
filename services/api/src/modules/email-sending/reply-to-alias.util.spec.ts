/**
 * Unit tests for resolveReplyToAlias.
 *
 * The helper has 4 distinct branches:
 *   1. POSTMARK_INBOUND_ADDRESS unset → return original replyTo (no aliasing)
 *   2. settingReplyTo null/undefined → return undefined (no forward target)
 *   3. Both set → return plus-addressed inbound alias
 *   4. Malformed inbound address → fall back to original replyTo
 */

import type { ConfigService } from '@nestjs/config';
import { resolveReplyToAlias } from './reply-to-alias.util.js';

function makeConfig(inboundAddress: string | undefined): ConfigService {
  return {
    get: jest.fn((key: string) =>
      key === 'POSTMARK_INBOUND_ADDRESS' ? inboundAddress : undefined,
    ),
  } as unknown as ConfigService;
}

describe('resolveReplyToAlias', () => {
  const projectId = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
  const replyTo = 'founder@example.com';
  const inbound = 'bda2ee7a@inbound.postmarkapp.com';

  it('returns the plus-addressed alias when both inbound and replyTo are set', () => {
    const config = makeConfig(inbound);
    const result = resolveReplyToAlias(config, projectId, replyTo);
    expect(result).toBe(`bda2ee7a+${projectId}@inbound.postmarkapp.com`);
  });

  it('returns the original replyTo when inbound is unset (back-compat)', () => {
    const config = makeConfig(undefined);
    const result = resolveReplyToAlias(config, projectId, replyTo);
    expect(result).toBe(replyTo);
  });

  it('returns undefined when settingReplyTo is null', () => {
    const config = makeConfig(inbound);
    const result = resolveReplyToAlias(config, projectId, null);
    expect(result).toBeUndefined();
  });

  it('returns undefined when settingReplyTo is undefined', () => {
    const config = makeConfig(inbound);
    const result = resolveReplyToAlias(config, projectId, undefined);
    expect(result).toBeUndefined();
  });

  it('falls back to original replyTo when inbound address is malformed (no @)', () => {
    const config = makeConfig('not-an-address');
    const result = resolveReplyToAlias(config, projectId, replyTo);
    expect(result).toBe(replyTo);
  });
});
