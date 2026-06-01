/**
 * Single source of truth for the outbound From: address.
 *
 * Shared by SendOrchestrator (production drafts) and TestEmailService
 * (founder test sends) so the two paths cannot drift — they did once, and
 * the test path kept plus-addressing (`hello+<slug>@send.vibefollow.com`)
 * after SendOrchestrator dropped it, contributing to the VibeSEO spam
 * incident (2026-05-20).
 *
 *   - DKIM verified  → send from the founder's own domain.
 *   - Pre-verification → send from the shared trial parent with a BARE
 *     localpart. No slug plus-addressing: it reads as spoofing to Gmail on a
 *     shared subdomain, and inbound replies route via projectId metadata
 *     (see reply-to-alias.util.ts), not the slug.
 */
export interface ResolveFromAddressInput {
  localpart: string;
  domainName: string;
  dkimVerified: boolean;
  trialParentDomain: string;
}

export function resolveFromAddress({
  localpart,
  domainName,
  dkimVerified,
  trialParentDomain,
}: ResolveFromAddressInput): string {
  return dkimVerified ? `${localpart}@${domainName}` : `${localpart}@${trialParentDomain}`;
}
