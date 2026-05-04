/**
 * Branded opaque token type. Plain strings are NOT assignable to ConfirmationToken
 * without an explicit cast — guards against accidentally passing user input where
 * a token is expected.
 */
export type ConfirmationToken = string & { readonly __brand: 'ConfirmationToken' };

/**
 * A pending destructive action that requires confirmation before execution.
 * Persisted by the ConfirmationStore between the agent's first call (which
 * receives a ConfirmationToken) and its second call (which presents the token
 * to actually perform the action).
 */
export interface PendingAction {
  /** Tool name (must start with `af_`). */
  toolName: string;
  /** The args the agent intends to pass to the tool on confirmation. */
  args: Record<string, unknown>;
  /** Founder who initiated the action. */
  founderId: string;
  /** Project the action is scoped to. */
  projectId: string;
  /** When the pending action was created. */
  createdAt: Date;
  /** When the token expires (createdAt + 60s by default). */
  expiresAt: Date;
}

/**
 * Confirmation store contract for destructive tools.
 *
 * **Implementation contract (binding for the feature 05 implementation):**
 *
 * - **TTL:** tokens expire 60 seconds after creation by default. Implementations
 *   MAY accept a per-call override but MUST default to 60s.
 * - **Single-use:** consume() deletes the token atomically. A consumed token
 *   cannot be re-consumed; consume() on an already-consumed token MUST return
 *   `null`, NOT throw.
 * - **HMAC-signed:** the returned token has the format `<random>.<hmac>`.
 *   consume() MUST verify the HMAC BEFORE deleting the underlying record —
 *   without HMAC verification, an attacker who guesses the random part could
 *   force-delete other tokens (a guess-and-delete attack).
 * - **Redis-backed:** the production implementation in feature 05 uses Redis
 *   via the existing `services/api/src/common/redis/` injection token.
 *   Reuses the existing connection.
 * - **Concurrency:** consume() MUST be safe under concurrent calls for the
 *   same token. Use Redis `GETDEL` (atomic) or a transactional `WATCH`/`MULTI`
 *   pattern. Two concurrent consume() calls on the same token MUST result in
 *   exactly one returning the PendingAction; the other MUST return null.
 *
 * Implementations MUST satisfy these guarantees. The interface itself is
 * deliberately small — feature 05 may add internal methods for cleanup,
 * metrics, etc., but they are not part of the public contract.
 */
export interface ConfirmationStore {
  /**
   * Create a new pending action and return a confirmation token. The token
   * is the only safe way to look up the action — the underlying record is
   * keyed by the token's random portion.
   */
  create(action: PendingAction): Promise<ConfirmationToken>;

  /**
   * Atomically look up + delete a pending action by its token. Returns the
   * stored PendingAction on success, or `null` if the token is missing,
   * expired, already consumed, or fails HMAC verification.
   *
   * Implementations MUST treat all four failure modes as `null` — do not
   * leak whether a token was missing vs invalid (timing-side-channel-resistance).
   */
  consume(token: string): Promise<PendingAction | null>;

  /**
   * Manually cancel a pending action without consuming it. Useful for
   * explicit cancel paths in the UI. No-op if the token is missing or
   * already consumed.
   */
  revoke(token: string): Promise<void>;
}

/**
 * Compile-time placeholder for the ConfirmationStore. Throws on every call
 * with a clear message so accidental use during feature 03/04 wiring (before
 * feature 05 lands the real Redis implementation) is loud, not silent.
 *
 * Drop-in usage in feature 03/04: `provide ConfirmationStore: NoopConfirmationStore`.
 * Feature 05 swaps this for the Redis-backed `RedisConfirmationStore`.
 */
export class NoopConfirmationStore implements ConfirmationStore {
  private static readonly NOT_IMPLEMENTED =
    'ConfirmationStore not implemented in this build (NoopConfirmationStore is a feature-02 placeholder; the Redis-backed store ships in feature 05)';

  create(_action: PendingAction): Promise<ConfirmationToken> {
    return Promise.reject(new Error(NoopConfirmationStore.NOT_IMPLEMENTED));
  }

  consume(_token: string): Promise<PendingAction | null> {
    return Promise.reject(new Error(NoopConfirmationStore.NOT_IMPLEMENTED));
  }

  revoke(_token: string): Promise<void> {
    return Promise.reject(new Error(NoopConfirmationStore.NOT_IMPLEMENTED));
  }
}
