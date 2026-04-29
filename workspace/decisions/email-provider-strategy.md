# Email Provider Strategy

**Status:** Proposed
**Date:** 2026-04-29
**Decider(s):** Founder + AI strategy review

## Context

The Step-6 onboarding (SMTP credentials form) is the highest-friction point in the entire founder journey. Roughly 60% of B2B SaaS founders already use a non-SMTP email provider (Postmark, Resend, SendGrid, SES, Workspace) and another 30% have nothing. Asking everyone to fill in SMTP host/port/user/password is an UX dead-end that contradicts the "AI employee — set it up in 10 minutes" positioning.

Two paths were genuinely considered:

- **Path A — Single-provider, no escape hatch.** We are the email infrastructure. Every customer's emails route through our managed Postmark account, on the founder's authenticated domain (Postmark Sender Signatures). No SMTP form, no provider selector, no BYO.
- **Path B — Multi-provider with auto-detect.** DNS-probe the founder's domain to identify their existing provider; surface "connect Postmark / Resend / SES / Workspace / SMTP" with first-class integrations for each.

## Decision

**Adopt Path A. Single provider, no escape hatch, no SMTP form.**

This is the harder, more opinionated, and more excellent call. Greatness is curatorial, not maximalist — the same logic Stripe used in 2010 (credit cards only), Loops uses today (owned sending only), Linear used vs. Jira (one workflow opinion). The founders we lose to "you have to migrate to our Postmark account" are not the founders this product is built for: anyone who refuses to delegate their sending infrastructure to us is anyone who hasn't internalised the "AI employee delegation" promise. They want a tool, not an employee. Different product, worse positioning, more competition.

## Concrete shape

### Onboarding flow (Step 6 replacement)

1. **Screen — Domain.**
   *"What domain should follow-ups send from?"*
   Founder types `acme.io`. We programmatically register the domain as a Postmark Sender Signature on our managed Postmark account.

2. **Screen — DNS.**
   Display 2 records (DKIM CNAME + DMARC TXT) with copy buttons. Auto-poll Postmark's verification API every 30 seconds. Realtime status indicator (typically green within 5 minutes on Cloudflare/Route53; longer on slower DNS).

3. **Screen — While you wait.**
   *"Want to fire a test send? We'll route it through `acme.send.aifollowups.com` until your domain verifies."*
   This is a transient trial path active **only during DNS propagation** — once the domain verifies, the test subdomain is no longer accessible to that project. This solves the "let me see this work end-to-end before I do DNS surgery" objection without giving founders a permanent half-baked sender.

### Inbound (replies)

- All inbound parsing flows through Postmark's parsed inbound webhook on a managed `replies.aifollowups.com` MX subdomain.
- Founders never configure inbound. They just see replies appear in the dashboard, tone-classified, with auto-pause already applied to negative-tone senders.
- The reply pipeline has a single, deeply tuned integration — not a fan-out across N provider parsers.

### Deliverability

- Centrally managed. We own the IP warm-up curve, the bounce/complaint webhook handling, the DMARC reporting, the deliverability dashboard.
- Our reputation is concentrated, monitored, and improvable. We can flag anomalies across the whole customer base because everyone runs on the same provider.

## What we explicitly do NOT support

- **No SMTP form anywhere.** Delete the existing `services/api/src/modules/email-sending/` SMTP transport code; replace with Postmark-only sender.
- **No "Advanced settings" panel** offering provider choice.
- **No BYO Postmark / BYO Resend / BYO SES.** A founder who has their own provider account opens a second one with us. (This is correct: an actual employee would get a new email account too.)
- **No Workspace / Gmail OAuth.** That's a different product (1:1 sales sequences from a personal mailbox, not autonomous lifecycle from a brand domain).
- **No "send through our shared subdomain" as a permanent option.** The transient trial mode during DNS propagation is the only exception — it self-destructs on verification.

## Trade-offs (eyes open)

| Trade-off | Why we accept it |
| --- | --- |
| ~30-40% of founders refuse to migrate from their existing provider → churn at email-setup | Self-selection. The remaining ~60-70% are exactly the audience this product is positioned for: founders who want to delegate, not configure. |
| Our deliverability reputation is concentrated on Postmark's IPs | We own this risk centrally and can monitor it; far better than dispersing it across customer-by-customer setups we can't see into. |
| Email costs sit on our P&L (not pass-through) | Postmark cost ≈ $22/mo per project at REQ-055 ceiling vs. $49–$149 plan revenue. Margin holds. Predictability is the point. |
| If Postmark has a bad day, every customer has a bad day | Acceptable concentration risk. Postmark's deliverability track record is the best in market. We mitigate via Postmark message-stream separation + monitoring, not by adding fallback providers (which dilutes our reputation everywhere). |
| Loss of optionality for enterprise customers who require BYO for compliance | Not in our market today. If a year from now we have meaningful enterprise pull demanding BYO for audit/compliance reasons, we add it then as a paid-tier feature with a real SLA — not now as speculative optionality. |

## Why this over Path B

**The multi-provider coverage advantage is illusory.** A founder so attached to their existing Resend setup that they refuse a new Postmark account is also a founder who hasn't fully internalised the autonomous-AI-employee proposition. They're still thinking like a marketer who wants more tools, not a delegator who wants someone to take work off their plate. We don't win that persona regardless of provider support.

**Cost of multi-provider is non-linear.** Each provider has its own bounce semantics, webhook signing, inbound parse format, sandbox restrictions, throughput limits, retry behaviour. AI generates the integration code fast — but the *understanding* of each provider's edge cases doesn't compress with AI assistance. Every weird Postmark/SES/Workspace failure mode is a real ops cost forever.

**Path B dilutes the reply-as-signal pipeline.** Postmark gives parsed inbound bodies in one webhook. SES needs S3+SNS+Lambda. Resend needs a second API call per reply. Workspace OAuth needs IMAP polling. Building tone-classify + auto-pause against this fan-out is materially harder than against one provider.

**Decision-paralysis at onboarding.** Even with auto-detect, the moment we surface "Postmark / Resend / SES / SMTP / shared-domain" the founder thinks they need to know which is best. They don't. They want us to choose. Path B's wow-moment (auto-detect) is shallow; Path A's wow-moment (zero-decision setup) is deeper.

## Implementation roadmap

This is a release-2 feature, not foundations work.

### Tasks

1. **`PostmarkSender` implementation** — wraps Postmark Server API for outbound; replaces the existing `EmailSender` interface implementation.
2. **`PostmarkSenderSignaturesClient`** — wraps Postmark's Sender Signatures API for programmatic domain registration + DKIM verification + polling.
3. **Onboarding wizard rewrite** — Step 6 becomes the 3-screen domain-auth flow above. Delete the SMTP form component; delete the `SmtpDto`; delete encryption-at-rest of SMTP credentials (no longer needed since we don't store any).
4. **Transient `*.send.aifollowups.com` mode** — Postmark sender pre-verified by us once; per-project access controlled by a server-side flag that flips off when the founder's own domain verifies.
5. **Inbound webhook on `replies.aifollowups.com`** — managed by us; founders never see a webhook URL.
6. **Deliverability dashboard (cross-project)** — internal admin tool to monitor bounce/complaint/spam rates across the whole customer base, since they all run on the same provider.
7. **Auto-send hard gate** — autopilot cannot fire until the domain has DKIM-verified. Drafts queue but don't send through the transient subdomain — only test-send on demand. (Anti-abuse + anti-deliverability-damage.)
8. **Migration path for existing test data** — wipe the `Setting.smtp_*` columns on `prisma migrate`; existing test projects fall back to the trial mode.

### Effort estimate

- New code: 1 week (PostmarkSender, Sender Signatures client, wizard rewrite, gate logic)
- Postmark account setup: half a day (managed account, message streams, inbound subdomain DNS)
- Migration + cleanup: half a day (drop SMTP table columns, delete dead code)
- QA + smoke: 2 days
- **Total: ~2 weeks calendar.**

### Sequencing

This depends on nothing in foundations being deferred. Recommend slotting as **release-2 feature 1** — without it, real founders cannot finish onboarding without lying to themselves about SMTP credentials. Every other release-2 feature can wait behind it.

## Reversibility

If a year from now we have meaningful enterprise pull for BYO Postmark (most likely first ask), add it as a paid-tier feature: same `EmailSender` interface, second implementation that uses the founder's server token instead of ours. Half a day of work, gated behind a "Contact sales" CTA. Resend / SES / Workspace remain deferred indefinitely unless customer pull justifies them.

The single-provider commitment is not irreversible. But making it now — and shipping the founder UX accordingly — is the bet.
