# Agentic Control Plane — Intake v1

This intake directory backs the `2026-05-03-agentic-control-plane` release. The
five strategy reports below were generated 2026-05-03 by parallel
high-expertise subagents and synthesize the architecture for this release.

## Source reports

Symlinked / referenced in `~/.claude/reports/`:

| Report | Focus |
|---|---|
| `2026-05-03-ux-bottleneck-audit.md` | End-to-end founder journey; identifies 6 manual-action surfaces an agent could replace; ranks by leverage |
| `2026-05-03-template-generation-strategy.md` | MJML skeleton + slot-fill + chat-as-token-mutation. 4 archetypes, 3-source brand capture, vibe-to-token translation table |
| `2026-05-03-chatbot-architecture-plan.md` | In-app chat: slide-over + Cmd+K, page-context injection, SSE streaming, 11 event types, Haiku/Sonnet routing, confirmation tokens |
| `2026-05-03-mcp-server-design.md` | Stdio-first MCP server, shared `packages/mcp-tools` registry, MCP-scoped api_keys, two-step destructive-action protocol |
| `2026-05-03-data-model-capability-gaps.md` | 5 missing primitives — Template, TriggerRuleConfig, ChatSession+ChatMessage+AgentAction, Audience, Sequence — block agentic vision |

## Cross-cutting decisions (all four control-plane reports converge)

1. **Single shared tool registry, two executors.** `packages/mcp-tools` holds
   tool/resource/prompt definitions exactly once. MCP and chatbot diverge only
   in auth + transport.
2. **Confirmation tokens for every destructive op.** 60s, single-use,
   HMAC-signed, Redis-stored. The agent cannot one-shot a destructive action.
3. **AgentAction audit log as a shared substrate.** Every agent write logs
   `(toolName, args, beforeState, afterState, confirmedBy)`. Surfaces in UI as
   "Claude activity timeline" and in MCP as audit trail.
4. **Templates use MJML, not raw HTML.** Hand-authored skeletons + slot-fill
   are the only architecture that survives Outlook (90% of B2B reads).
5. **Custom trigger rules become data, not code.** TriggerRuleConfig rows with
   JSON predicates; chat compiler converts natural language to predicates.
   The wedge feature.

## Feature dependency graph

```
01-control-plane-schema
  ├──→ 02-shared-tool-registry
  │      ├──→ 03-chat-mvp-readonly
  │      ├──→ 04-mcp-stdio-mvp
  │      └──→ 05-chat-write-tools
  │            └──→ 08-chat-template-refinement (also depends on 06, 07)
  ├──→ 06-brand-profile-capture
  │      └──→ 07-mjml-template-generation
  │            └──→ 08-chat-template-refinement
  ├──→ 09-trigger-rules-as-data (depends on 02, 05)
  ├──→ 10-reply-copilot (depends on 02, 05)
  └──→ 11-audience-and-sequences (depends on 02, 05, 07, 09)
```

01 is the gate — every other feature depends on at least one of its primitives.
02 is the second gate for the chat/MCP track. 06+07 form the templates spine
that 08 refines.

## Out of scope for this release

- **Hosted SSE/HTTP MCP transport.** Stdio-only for v1; hosted clients deferred.
- **OAuth flow for third-party MCP clients.** Deferred to a later release.
- **Drag-drop / WYSIWYG template editor.** Intentionally never — chat refinement only.
- **Auto-send replies on high-confidence drafts.** REQ-072 unchanged: AI drafts,
  founder approves.
- **Proactive agent emails** (e.g. "your bounce rate is climbing"). Phase 2 candidate.
- **Multi-tenant agent service account.** Every tool call inherits the founder JWT.
- **Pricing-page billing automation** for ChatBudget overage. Manual at first.

## Effort estimate (synthesis across reports)

- 01–02: foundation, ~2 weeks
- 03: chat MVP, 12 dev-days
- 04: MCP stdio, 5 days
- 05: write tools + confirmation, 8 days
- 06–07: brand capture + template gen, 4–5 weeks
- 08: chat template refinement, 1–2 weeks
- 09: trigger rules as data, 1–2 weeks
- 10: reply co-pilot, 1 week
- 11: audience + sequences, 2 weeks

Total: 10–12 weeks to full release. First founder-visible agentic feature
(read-only chat MVP) ships at ~3 weeks.
