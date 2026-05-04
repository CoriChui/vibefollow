import { applyPiiMaskToUser, applyPiiMaskToUserList, maskEmail } from './pii-mask.js';

describe('maskEmail', () => {
  it('masks a standard email to first-char + *** + @ + domain', () => {
    expect(maskEmail('alice@example.com')).toBe('a***@example.com');
  });

  it('handles single-character local part', () => {
    expect(maskEmail('x@example.com')).toBe('x***@example.com');
  });

  it('handles plus-addressing in local part', () => {
    expect(maskEmail('alice+newsletter@example.com')).toBe('a***@example.com');
  });

  it('returns the value unchanged when no "@" is present', () => {
    expect(maskEmail('notanemail')).toBe('notanemail');
  });

  it('returns empty string unchanged', () => {
    expect(maskEmail('')).toBe('');
  });

  it('preserves subdomain in domain part', () => {
    expect(maskEmail('bob@mail.company.io')).toBe('b***@mail.company.io');
  });
});

describe('applyPiiMaskToUser', () => {
  const base = { id: 'u1', email: 'alice@example.com', lifecycleStage: 'activated' };

  it('masks email when users:read:pii scope is absent', () => {
    const result = applyPiiMaskToUser(base, ['users:read', 'metrics:read']);
    expect(result.email).toBe('a***@example.com');
  });

  it('does not mask email when users:read:pii scope is present', () => {
    const result = applyPiiMaskToUser(base, ['users:read:pii']);
    expect(result.email).toBe('alice@example.com');
  });

  it('returns user unchanged when email is null', () => {
    const noEmail = { id: 'u2', email: null };
    const result = applyPiiMaskToUser(noEmail, []);
    expect(result.email).toBeNull();
  });

  it('returns user unchanged when email is undefined', () => {
    const noEmail: { id: string; email?: string | null } = { id: 'u3' };
    const result = applyPiiMaskToUser(noEmail, []);
    expect(result.email).toBeUndefined();
  });

  it('does not mutate the original object', () => {
    const original = { ...base };
    applyPiiMaskToUser(original, []);
    expect(original.email).toBe('alice@example.com');
  });
});

describe('applyPiiMaskToUserList', () => {
  const users = [
    { id: 'u1', email: 'alice@example.com' },
    { id: 'u2', email: 'bob@example.com' },
    { id: 'u3', email: null },
  ];

  it('masks emails in all users when pii scope absent', () => {
    const result = applyPiiMaskToUserList(users, []);
    expect(result[0]?.email).toBe('a***@example.com');
    expect(result[1]?.email).toBe('b***@example.com');
    expect(result[2]?.email).toBeNull();
  });

  it('returns users unmodified when pii scope present', () => {
    const result = applyPiiMaskToUserList(users, ['users:read:pii']);
    expect(result[0]?.email).toBe('alice@example.com');
    expect(result[1]?.email).toBe('bob@example.com');
  });

  it('returns an empty array unchanged', () => {
    const result = applyPiiMaskToUserList([], []);
    expect(result).toEqual([]);
  });
});
