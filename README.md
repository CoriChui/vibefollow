# Vibefollow

A lifecycle-email agent for SaaS products. It watches product events, decides who should hear from you and drafts the email in your voice, grounded in what it knows about your product.

## What it does

- **Grounded drafts:** Claude writes each email from a per-project knowledge base (docs, product facts, brand profile) stored as pgvector embeddings.
- **Hallucination audit:** every send is logged with the draft that produced it, so a wrong claim can be traced back.
- **Triggers and sequences:** rules on product events, cohort-based drafts, quiet hours and throttling.
- **Deliverability:** sends through Postmark from the customer's own domain (DKIM set up through the Domains API), handles replies and keeps a suppression list.
- **Integrations:** a JS SDK (`packages/sdk`), an MCP server and tools (`services/mcp`, `packages/mcp-tools`) so agents can drive it, and a docs site.

## Stack

pnpm + Turborepo monorepo. NestJS 11, Prisma, PostgreSQL 16 + pgvector, BullMQ + Redis, Postmark, Stripe, Anthropic SDK. Web: React 19, Vite, Tailwind, shadcn/ui. Tests run under a per-package coverage ratchet (`pnpm ratchet:coverage:check`), so coverage can't drop.

## Run it

Needs Node 20+, pnpm 9 and Docker.

```bash
pnpm install
cp .env.example .env    # add your own API keys
docker compose up -d    # Postgres and Redis
pnpm dev
pnpm test
```

## Status

Built April to June 2026. Not running as a service now. Published as a code sample.
