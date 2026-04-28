/**
 * Banned AI self-identification phrases.
 *
 * The Revenue Manager must never reveal that it is an AI. These patterns are
 * tested case-insensitively against the email subject, body_text, and body_html.
 *
 * Maintenance: when adding a pattern, add a corresponding test case in
 * content-validator.spec.ts to protect against future regressions.
 */
export const AI_SELF_ID_TERMS: readonly RegExp[] = [
  /as an? ai/i,
  /i am an? ai/i,
  /language model/i,
  /as a chatbot/i,
  /i am chatgpt/i,
  /i am claude/i,
  /i['']m an? ai/i,
  /large language/i,
];
