/**
 * PII masking utilities for MCP loopback responses.
 *
 * Email addresses are masked unless the caller holds the `users:read:pii` scope.
 * Mask format: first character of the local part + "***" + "@" + domain.
 *   e.g. alice@example.com → a***@example.com
 */

/**
 * Mask a single email address.
 * Returns the original value unchanged if it is falsy or does not contain "@".
 */
export function maskEmail(email: string): string {
  if (!email || !email.includes('@')) return email;
  const atIndex = email.indexOf('@');
  const local = email.slice(0, atIndex);
  const domain = email.slice(atIndex + 1);
  const firstChar = local[0] ?? '';
  return `${firstChar}***@${domain}`;
}

/**
 * Apply PII masking to a single user object.
 * No-op when `users:read:pii` is in the caller's scope list.
 */
export function applyPiiMaskToUser(
  user: { email?: string | null; [key: string]: unknown },
  scopes: readonly string[],
): typeof user {
  if (scopes.includes('users:read:pii')) return user;
  if (!user.email) return user;
  return { ...user, email: maskEmail(user.email) };
}

/**
 * Apply PII masking to a list of user objects.
 * No-op when `users:read:pii` is in the caller's scope list.
 */
export function applyPiiMaskToUserList(
  users: ReadonlyArray<{ email?: string | null; [k: string]: unknown }>,
  scopes: readonly string[],
): typeof users {
  if (scopes.includes('users:read:pii')) return users;
  return users.map((u) => applyPiiMaskToUser(u, scopes));
}
