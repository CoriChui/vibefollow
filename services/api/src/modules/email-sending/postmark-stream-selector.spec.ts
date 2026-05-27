import { selectPostmarkStream } from './postmark-stream-selector.js';

describe('selectPostmarkStream', () => {
  it('returns outbound for payment_failed (dunning)', () => {
    expect(selectPostmarkStream('payment_failed', 'broadcast')).toBe('outbound');
  });

  it('returns outbound for account_verification', () => {
    expect(selectPostmarkStream('account_verification', 'broadcast')).toBe('outbound');
  });

  it('returns outbound for password_reset', () => {
    expect(selectPostmarkStream('password_reset', 'broadcast')).toBe('outbound');
  });

  it('returns outbound for reply-draft sends', () => {
    expect(selectPostmarkStream('reply', 'broadcast')).toBe('outbound');
  });

  it('returns broadcast for welcome (lifecycle)', () => {
    expect(selectPostmarkStream('welcome', 'broadcast')).toBe('broadcast');
  });

  it('returns broadcast for onboarding_stall', () => {
    expect(selectPostmarkStream('onboarding_stall', 'broadcast')).toBe('broadcast');
  });

  it('returns broadcast for churn_signal', () => {
    expect(selectPostmarkStream('churn_signal', 'broadcast')).toBe('broadcast');
  });

  it('returns broadcast for re_engagement', () => {
    expect(selectPostmarkStream('re_engagement', 'broadcast')).toBe('broadcast');
  });

  it('returns broadcast for unknown trigger rules (safe default)', () => {
    expect(selectPostmarkStream('new_unknown_rule_2027', 'broadcast')).toBe('broadcast');
  });

  it('returns broadcast when triggerRule is undefined', () => {
    expect(selectPostmarkStream(undefined, 'broadcast')).toBe('broadcast');
  });

  it('honors a custom broadcast stream name (per-project provisioning)', () => {
    expect(selectPostmarkStream('welcome', 'broadcast-vibeseo')).toBe('broadcast-vibeseo');
  });
});
