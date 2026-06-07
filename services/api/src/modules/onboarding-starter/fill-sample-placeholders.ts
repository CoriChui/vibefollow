/**
 * Personalization-token fill for starter-email SAMPLE sends.
 *
 * Starter emails are stored with raw `{{first_name}}` tokens (the reveal's
 * client-side preview substitutes "Alex" for display). Production drafts
 * substitute the tracked user's real data in the draft pipeline — but sample
 * sends go to the FOUNDER's own inbox, so we fill with the founder's first
 * name and fall back to the same defaults template-renderer uses, ensuring
 * no raw token ever reaches a real inbox (prod incident 2026-06-07: founder
 * received "Hi {{first_name}},").
 */
export function fillSamplePlaceholders(value: string, founderName: string | null): string {
  const trimmed = founderName?.trim() ?? '';
  const firstName = trimmed.split(/\s+/)[0] || 'there';
  const fullName = trimmed || 'there';

  return value
    .split('{{first_name}}')
    .join(firstName)
    .split('{{full_name}}')
    .join(fullName)
    .split('{{last_name}}')
    .join('')
    .split('{{email}}')
    .join('')
    .split('{{company}}')
    .join('your team');
}
