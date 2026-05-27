/**
 * Postmark MessageStream selector.
 *
 * Postmark partitions outbound mail into Message Streams, each with its
 * own reputation pool and abuse heuristics:
 *
 *   - `outbound`  — transactional: account verification, password reset,
 *                   payment-failure dunning. Recipients expect these;
 *                   low-complaint reputation pool.
 *   - `broadcast` — lifecycle / marketing: welcome, onboarding nudges,
 *                   re-engagement, churn winback. Higher complaint
 *                   tolerance, separate reputation.
 *
 * Sending lifecycle mail on the transactional stream poisons the
 * transactional reputation pool — a single complaint on a "welcome"
 * email then degrades inbox placement for the customer's critical
 * `payment_failed` dunning. We route by `triggerRule` per send.
 *
 * The mapping is intentionally conservative: anything we explicitly
 * call out as TRANSACTIONAL goes through `outbound`; anything else
 * (including unknown rule names from future migrations) defaults to
 * broadcast — the safer reputation pool for a mis-classified send.
 */

/**
 * Trigger rules whose drafts are TRULY transactional (recipient is
 * expecting the email; failure to deliver is a customer-support issue).
 * Everything else flows to broadcast.
 */
const TRANSACTIONAL_TRIGGERS = new Set<string>([
  // Payment dunning — recipient's card was declined; they need to act.
  'payment_failed',
  // Account verification / password-reset paths use the same global
  // sender; included here for completeness even though they don't
  // flow through the trigger-rules engine today.
  'account_verification',
  'password_reset',
  // Reply-draft sends (founder replied via assistant) are 1:1
  // conversations — keep them on the transactional stream.
  'reply',
]);

/**
 * Returns the Postmark MessageStream name to use for a given draft.
 *
 * @param triggerRule  - The draft's trigger rule slug (e.g. `welcome`,
 *                       `payment_failed`). Unknown / missing → broadcast.
 * @param broadcastStreamName - The configured broadcast stream name (per
 *                              env: POSTMARK_BROADCAST_STREAM, default
 *                              `broadcast`).
 */
export function selectPostmarkStream(
  triggerRule: string | undefined,
  broadcastStreamName: string,
): string {
  if (triggerRule && TRANSACTIONAL_TRIGGERS.has(triggerRule)) {
    return 'outbound';
  }
  return broadcastStreamName;
}
