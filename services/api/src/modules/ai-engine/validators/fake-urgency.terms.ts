/**
 * Banned fake-urgency phrases.
 *
 * These patterns are tested case-insensitively against the email subject,
 * body_text, and body_html. Keep the list focused — prefer high-precision
 * patterns over broad ones to minimise false positives.
 *
 * Maintenance: when adding a pattern, add a corresponding test case in
 * content-validator.spec.ts to protect against future regressions.
 */
export const FAKE_URGENCY_TERMS: readonly RegExp[] = [
  /last chance/i,
  /expires today/i,
  /only \d+ left/i,
  /act now/i,
  /limited time/i,
  /don['']t miss/i,
  /offer ends/i,
  /time is running out/i,
  /hurry up/i,
  /today only/i,
];
