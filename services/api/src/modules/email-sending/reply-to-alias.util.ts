/**
 * Reply-To alias helper — when Postmark inbound is configured AND the project
 * has a non-empty `settings.replyTo`, outbound emails use the Postmark inbound
 * address as Reply-To (with plus-addressing for project traceability). Replies
 * fire the inbound webhook, get tone-classified, and are forwarded to the
 * project's true reply-to address by ReplyForwarderService.
 *
 * Returns the original `settingReplyTo` (or undefined) when:
 *  - POSTMARK_INBOUND_ADDRESS is not set (operator hasn't configured inbound), OR
 *  - settingReplyTo is null/empty (project hasn't set a forward target).
 *
 * In those cases, replies bypass the AI — same behavior as before this feature.
 */

import type { ConfigService } from '@nestjs/config';
import type { Env } from '@ai-revenue-manager/shared';

export function resolveReplyToAlias(
  config: ConfigService<Env, true> | ConfigService<Env>,
  projectId: string,
  settingReplyTo: string | null | undefined,
): string | undefined {
  // `config.get(..., { infer: true })` widens to `unknown` under the
  // `ConfigService<Env>` (non-validated) overload — one of our callers
  // uses it. Narrow defensively via `typeof` so eslint's no-unsafe rules
  // stay clean without a cast.
  const rawInbound: unknown = config.get('POSTMARK_INBOUND_ADDRESS', { infer: true });
  const inboundAddress = typeof rawInbound === 'string' ? rawInbound : undefined;
  const replyTo = settingReplyTo ?? undefined;

  if (!inboundAddress || !replyTo) {
    return replyTo;
  }

  // Plus-addressing: <hash>+<projectId>@inbound.postmarkapp.com → Postmark
  // preserves "<projectId>" in the MailboxHash field of the inbound payload.
  // Useful for fast project lookup; primary thread routing still uses In-Reply-To.
  const [local, domain] = inboundAddress.split('@');
  if (!local || !domain) {
    return replyTo;
  }
  return `${local}+${projectId}@${domain}`;
}
