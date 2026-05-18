# VibeFollow Developers settings page — implementation plan

Status: ready to execute Phase Dev1 against existing backend.
Authored 2026-05-15.

The in-app surface where authenticated customers manage their API integration with VibeFollow. Lives at `apps/web/src/routes/projects/settings.tsx` as a new section, alongside the existing `SendingDomainSection`, `KnowledgeBaseSection`, `KeyActionsSection`, etc.

Companion doc: `docs/vibefollow-sdk-implementation.md` covers the npm-published `@vibefollow/sdk` library. This doc covers the dashboard UI that *generates the credentials the SDK consumes*.

## 0. Locked decisions

| # | Decision | Value |
| --- | --- | --- |
| 1 | Page location | Sub-section inside `apps/web/src/routes/projects/settings.tsx` (matches existing `*Section` pattern) — NOT a top-nav route |
| 2 | Section name in UI | "Developers" |
| 3 | Anchor / hash | `#developers` (settings.tsx scrolls to the anchor on direct link) |
| 4 | API key prefix in UI display | Synthesize `sk_live_•••• <last4>` in the frontend; defer backend `keyPrefix` column migration to a separate ticket |
| 5 | Phase Dev1 scope | API Keys + SDK Quickstart only. Defer MCP exposure, Webhooks UI, Event log, Test mode |

## 1. Backend ground truth (verified 2026-05-15)

The api-keys module already exists with a complete REST surface. No backend work required for Phase Dev1.

| Endpoint | Verb | Body / params | Returns |
| --- | --- | --- | --- |
| `/api/projects/:projectId/api-keys` | `POST` | `{ name: string }` (1–64 chars) | `201 { data: IssuedApiKey }` — includes one-time `plaintext` field |
| `/api/projects/:projectId/api-keys` | `GET` | — | `200 { data: ApiKeyListItem[] }` |
| `/api/projects/:projectId/api-keys/:id` | `DELETE` | — | `204` |
| `/api/projects/:projectId/mcp-keys` | same trio | same shape | for `keyType=mcp` (deferred from Dev1) |

### Types (from `api-key.service.ts`)

```ts
// Returned exactly once when a key is issued — plaintext is never returnable again.
interface IssuedApiKey {
  id: string;
  plaintext: string;           // sole opportunity to display/copy the secret
  last4: string;
  name: string;
  keyType: 'ingest' | 'mcp';
  scopes: string[];
  createdAt: Date;
  status: 'active' | 'revoked';
}

// Returned by list — no plaintext, only last4 + metadata.
interface ApiKeyListItem {
  id: string;
  name: string;
  last4: string;
  keyType: 'ingest' | 'mcp';
  scopes: string[];
  status: 'active' | 'revoked';
  lastUsedAt: Date | null;
  createdAt: Date;
  revokedAt: Date | null;
}
```

### Gaps (deferred to follow-up tickets — NOT blocking Dev1)

| Gap | Impact | Ticket |
| --- | --- | --- |
| `IssueApiKeyDto` accepts only `name` — no scope picker | UI hides scope selection in Dev1; all keys get default scopes | TICK-keys-scope-input (Dev1.5) |
| No `keyPrefix` column in `ApiKey` | UI synthesizes `sk_live_` display; cannot distinguish live vs test | TICK-keys-prefix-migration (Dev3) |
| No outbound webhook emission infra | Webhooks UI impossible | TICK-webhooks-backend (Dev2) |
| No per-project event log buffer | Live event-log tail impossible | TICK-events-buffer (Dev3) |
| No `sk_test_` environment separation | Test mode impossible | TICK-test-mode (Dev3) |

## 2. File layout — Phase Dev1

```
apps/web/src/
├── routes/projects/
│   └── settings.tsx                            # MODIFIED — add <DevelopersSection /> + register tab
├── components/settings/                        # NEW directory (matches the existing sectional pattern)
│   ├── developers-section.tsx                  # NEW — top-level <DevelopersSection projectId={...} />
│   ├── api-keys-panel.tsx                      # NEW — list + create + revoke
│   ├── create-key-dialog.tsx                   # NEW — modal with name input + post-creation reveal
│   ├── reveal-key-dialog.tsx                   # NEW — shows plaintext once, copy-to-clipboard
│   ├── sdk-quickstart-panel.tsx                # NEW — install snippet + 5-line init w/ key picker
│   └── __tests__/
│       ├── developers-section.test.tsx         # NEW
│       ├── api-keys-panel.test.tsx             # NEW
│       └── create-key-dialog.test.tsx          # NEW
├── lib/
│   └── api-keys-client.ts                      # NEW — thin fetch wrapper over /api/.../api-keys
└── lib/date-utils.ts                           # NO CHANGE — used to format lastUsedAt
```

Net delta: 5 new components, 3 test files, 1 client wrapper, 1 edit to `settings.tsx`. ~600 lines TS + ~250 lines tests.

## 3. Section UI structure (top-down)

```
┌────────────────────────────────────────────────────────────────────────────┐
│ Developers                                                                 │
│ Wire your product into VibeFollow. Manage API keys and find SDK install    │
│ snippets here. Webhooks + event logs are coming after the next release.    │
├────────────────────────────────────────────────────────────────────────────┤
│                                                                            │
│ ┌─ API Keys ────────────────────────────────────────────────────────────┐ │
│ │                                                       [Create new key]│ │
│ │                                                                       │ │
│ │ NAME             KEY                  LAST USED        STATUS    ⋮    │ │
│ │ Production       sk_live_••••a1c4    2 minutes ago    active     ⋮    │ │
│ │ Local dev        sk_live_••••2f8e    never            active     ⋮    │ │
│ │ Old (legacy)     sk_live_••••99ff    Apr 22           revoked         │ │
│ │                                                                       │ │
│ └───────────────────────────────────────────────────────────────────────┘ │
│                                                                            │
│ ┌─ SDK Quickstart ──────────────────────────────────────────────────────┐ │
│ │                                                                       │ │
│ │ 1. Install                                                            │ │
│ │    [npm] [pnpm] [yarn]   $ npm install @vibefollow/sdk                │ │
│ │                                                                       │ │
│ │ 2. Identify users and track events                                    │ │
│ │    Use this key: [Production ▼]                                       │ │
│ │                                                                       │ │
│ │    import { VibeFollow } from '@vibefollow/sdk';                      │ │
│ │    const vf = new VibeFollow({                                        │ │
│ │      apiKey: process.env.VIBEFOLLOW_API_KEY!  // sk_live_…<last4>    │ │
│ │    });                                                                │ │
│ │    await vf.users.identify('usr_42', { email: 'jane@acme.io' });      │ │
│ │    await vf.users.signedUp('usr_42', { plan: 'pro' });                │ │
│ │                                                                       │ │
│ │    [Copy snippet]    [View full SDK README →]                         │ │
│ └───────────────────────────────────────────────────────────────────────┘ │
│                                                                            │
│ ┌─ Coming soon ─────────────────────────────────────────────────────────┐ │
│ │ • Webhook endpoints (subscribe to email.opened / email.replied / …)   │ │
│ │ • Live event log                                                      │ │
│ │ • Sandbox / test mode                                                 │ │
│ └───────────────────────────────────────────────────────────────────────┘ │
└────────────────────────────────────────────────────────────────────────────┘
```

The "Coming soon" block is deliberately concrete — sets expectations and reduces "do you support X?" support questions.

> **Status note (2026-05-17):** copy in `developers-section.tsx` is now stale and
> needs revising in a follow-up patch (do NOT edit the component here — this is
> a plan-only annotation). Specifically:
>
> - The `COMING_SOON_ITEMS` constant currently lists "Webhook endpoints" as a
>   coming-soon bullet. Per §14.1 below this item has flipped to **Building now**
>   and must be removed from `COMING_SOON_ITEMS` once the panel ships.
> - The section blurb ("Webhooks and event logs are coming after the next
>   release.") should be updated to reflect that webhooks are in active build
>   and that the docs site `docs.vibefollow.com` is also coming online in
>   parallel.
> - The `SDK_README_URL` in `sdk-quickstart-panel.tsx` currently points at
>   `https://www.npmjs.com/package/@vibefollow/sdk`. With `docs.vibefollow.com`
>   landing in parallel, the link target should move there once the docs page
>   exists. Tracked separately.

## 4. Component contracts

### 4.1 `<DevelopersSection projectId={projectId} />`

Top-level. Reads no remote data itself — orchestrates children. Composes:

- `<ApiKeysPanel projectId={projectId} onKeyIssued={…} />`
- `<SdkQuickstartPanel projectId={projectId} keys={…} />`
- `<ComingSoonBlock />` (static)

Lifts state to share the list of keys between panels (the Quickstart key picker depends on the API Keys list).

```tsx
export function DevelopersSection({ projectId }: { projectId: string }) {
  const [keys, setKeys] = useState<ApiKeyListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void listApiKeys(projectId)
      .then((r) => { if (!cancelled) setKeys(r); })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : 'Failed to load keys'))
      .finally(() => setLoading(false));
    return () => { cancelled = true; };
  }, [projectId]);

  return (
    <section id="developers" className="space-y-8">
      <SectionHead title="Developers" subtitle="…" />
      <ApiKeysPanel projectId={projectId} keys={keys} loading={loading} error={error} onChange={setKeys} />
      <SdkQuickstartPanel keys={keys} />
      <ComingSoonBlock />
    </section>
  );
}
```

### 4.2 `<ApiKeysPanel projectId keys loading error onChange />`

Renders the table. Action buttons trigger dialogs.

| State | UI |
| --- | --- |
| `loading=true` | 3-row skeleton (matches the live row dimensions) |
| `error !== null` | Inline error card with retry |
| `keys.length === 0` | Empty state with single "Create your first key" CTA |
| Otherwise | Table |

Each row:
- Name (truncate at ~30 chars)
- Masked key (`sk_live_•••• <last4>`) — clicking copies the *masked* string only (not the plaintext, which is unavailable)
- Last used: relative time via `date-utils.ts` (`2 minutes ago`, `Apr 22`)
- Status pill: `active` (green) or `revoked` (muted)
- Row menu (⋮): "Revoke key…" (active) | "Already revoked" (disabled, revoked)

Confirmation dialog before revoke. Optimistic update with rollback on error.

### 4.3 `<CreateKeyDialog open onClose onIssued />`

Modal. One field: `name` (1–64 chars). POST to `/api/projects/:projectId/api-keys`. On success, **immediately open `<RevealKeyDialog />` with the returned plaintext** and close this one.

```tsx
const handleSubmit = async () => {
  try {
    const issued = await issueApiKey(projectId, { name });
    onIssued(issued);                  // parent opens RevealKeyDialog
    onClose();
  } catch (err) { /* surface inline */ }
};
```

### 4.4 `<RevealKeyDialog issued onClose />`

The "you see this once" moment. Critical UX requirements:

- Plaintext displayed in a monospace block, full width, line-wrapped
- "Copy to clipboard" button (primary action)
- Warning copy: *"This is the only time you'll see this key. If you lose it, you'll need to create a new one."*
- Close-on-outside-click is **disabled** — close requires explicit "I've saved it" button (prevents accidental dismissal)
- ESC also disabled while plaintext is visible

### 4.5 `<SdkQuickstartPanel keys />`

Read-only widget. Three tabs for install command (`npm` / `pnpm` / `yarn`). Below it, a `<Select>` to pick which key's `last4` to embed in the comment (this is purely cosmetic — the real value is in env vars; we just show which key the comment is about). Code block has a copy button.

If `keys.length === 0`: show "Create a key first to see your install snippet."

```ts
// Generated snippet shape — the actual plaintext NEVER appears here; we just hint
// at the key the user just created via its last4.
const snippet = (key?: ApiKeyListItem) => `
import { VibeFollow } from '@vibefollow/sdk';

const vf = new VibeFollow({
  apiKey: process.env.VIBEFOLLOW_API_KEY!,${key ? `   // sk_live_…${key.last4}` : ''}
});

await vf.users.identify('usr_42', { email: 'jane@acme.io' });
await vf.users.signedUp('usr_42', { plan: 'pro' });
`.trim();
```

### 4.6 `lib/api-keys-client.ts`

Thin fetch wrapper. Uses the existing api-client pattern (check what `apps/web/src/lib/api.ts` or similar uses — there should be a shared helper for the JWT cookie). Three functions:

```ts
export async function listApiKeys(projectId: string): Promise<ApiKeyListItem[]>;
export async function issueApiKey(projectId: string, body: { name: string }): Promise<IssuedApiKey>;
export async function revokeApiKey(projectId: string, keyId: string): Promise<void>;
```

Each maps `{ data }` envelope and `{ errors }` envelope to either a typed return or a thrown `Error(envelope.errors[0].message)`.

## 5. Routing + settings.tsx integration

Existing `settings.tsx` uses an in-page navigation pattern (sub-sections within a single route). The change:

1. Add `<DevelopersSection projectId={projectId} />` to the section list.
2. Register "Developers" in the section nav (whatever existing tab/anchor mechanism is in place — likely a left-rail or top-tab).
3. Hash-link support: `#developers` scrolls to the section on first paint.

No new top-level route. No `<Route />` change in `app.tsx`.

## 6. UI primitives — strict use of the project's design system

Per `apps/web/CLAUDE.md` form-element rule, **all** form inputs must use the custom primitives:

| Native | Use |
| --- | --- |
| `<select>` | `<Select>` + `<SelectTrigger>` + `<SelectContent>` + `<SelectItem>` from `ui/select.tsx` |
| `<input type="text">` | `<Input>` from `ui/input.tsx` |
| Dialog/modal | Whatever the existing settings sections use (likely Radix-backed `<Dialog>` from `ui/`) |
| Button | `<Button>` from `ui/button.tsx` |
| Table | Whatever pattern the existing `KeyActionsSection` / `KnowledgeBaseSection` uses (check before reaching for a new primitive) |

Skeleton: `<Skeleton>` from `ui/skeleton.tsx` (already used elsewhere in settings).

Toast/snackbar for success+error: whatever the existing pattern is — check `SendingDomainSection` for a confirmation toast example.

## 7. Empty + error + loading states (every panel needs all three)

| State | Behavior |
| --- | --- |
| **Loading** | Skeleton matching the loaded layout exactly (height, column widths). Per memory: "skeleton sizes must match the real components exactly." |
| **Empty** | API Keys: "Create your first key" CTA. Quickstart: "Create a key first to see your install snippet." |
| **Error** | Inline error card with retry button. Network errors → "Couldn't reach VibeFollow. Check your connection and retry." 4xx → surface the error envelope message. |
| **Optimistic action failure** | Revoke key fails → roll back the row state, show toast with retry button |
| **One-time key reveal** | If the user closes the reveal dialog without copying, show a non-blocking warning toast: "You won't be able to see this key again — but you can always create a new one." |

## 8. Tests — minimum coverage

| File | What |
| --- | --- |
| `developers-section.test.tsx` | Renders skeleton then table; renders empty state; renders error |
| `api-keys-panel.test.tsx` | Lists rows with masked keys, status pills, last-used relative time; clicking "Create" opens dialog; clicking row menu → "Revoke" opens confirmation; revoke confirms → DELETE called → row removed; revoke fails → row restored |
| `create-key-dialog.test.tsx` | Name field validates 1–64 chars; submit calls POST with `{ name }`; success → onIssued callback with plaintext, dialog closes; 422 → inline error |
| `sdk-quickstart-panel.test.tsx` | Renders install tab variants (npm/pnpm/yarn); key selector populates from `keys` prop; snippet contains `last4` of selected key; "Copy snippet" puts text on clipboard (jsdom mock) |
| Integration via MSW | `listApiKeys` → table renders; `issueApiKey` returns plaintext → reveal dialog opens; `revokeApiKey` → row marked revoked |

Coverage gate: ≥80% lines on the new files. Existing settings tests must continue to pass.

## 9. Acceptance criteria

### Phase Dev1 — DoD (target: 1–1.5 days)

- [x] All files in §2 layout exist
- [x] `<DevelopersSection />` rendered inside `settings.tsx` at `#developers` anchor (mounted on the Integrations tab; legacy `<ApiKeysSection />` deleted per §13.4 — `components/api-keys-section.tsx` no longer exists in the tree)
- [x] Full CRUD flow against existing `/api/projects/:projectId/api-keys` endpoints (verified in `api-keys-client.ts`: `listApiKeys` / `issueApiKey` / `revokeApiKey`)
- [x] One-time plaintext reveal dialog (close requires explicit confirmation — `onInteractOutside`, `onEscapeKeyDown`, `onPointerDownOutside` all preventDefault'd in `reveal-key-dialog.tsx`)
- [x] SDK Quickstart panel with install + 5-line init snippet + key picker (npm/pnpm/yarn tabs + active-keys-only `<Select>` driving `// sk_live_…<last4>` hint)
- [x] Loading, empty, error states for both panels (`ApiKeysPanel` has skeleton-row / empty CTA / error card; `SdkQuickstartPanel` has skeleton + "Create a key first" empty copy)
- [x] All tests in §8 pass (test files present: `developers-section.test.tsx`, `api-keys-panel.test.tsx`, `create-key-dialog.test.tsx` — note: `sdk-quickstart-panel.test.tsx` from §8 not present, see flag below)
- [x] `turbo --filter @ai-revenue-manager/web lint check-types test` clean (verified on main 2026-05-17)
- [x] No regression on existing settings sections (manually verify each section still renders)

> **Status note (2026-05-17):** Phase Dev1 is shipped against the spec above.
> Sole flagged deviation from §8: the planned `sdk-quickstart-panel.test.tsx`
> never landed — coverage for the Quickstart panel is currently implicit via
> `developers-section.test.tsx`. Tracked as a follow-up.

### Phase Dev2 — Webhooks (ACTIVE BUILD as of 2026-05-17, target: 2–3 days; backend + frontend)

> **Status note (2026-05-17):** the original "defer until first webhook-asking
> customer" gate was lifted. `@vibefollow/sdk@1.0.0` shipped to npm advertising
> `constructEvent()` signature verification, so leaving emission unbuilt is a
> credibility gap (see §14.1). This DoD is now the active spec for the
> webhooks work in flight in parallel with the docs site below.

Backend additions (Shipped 2026-05-17):

- [x] `WebhookEndpoint` Prisma model: `id`, `projectId`, `url`, `signingSecret`, `events: String[]`, `status`, `createdAt`, `disabledAt`
- [x] `WebhookEventDelivery` Prisma model: `id`, `endpointId`, `eventType`, `payload: Json`, `status`, `responseStatus`, `responseBody`, `attempts`, `nextRetryAt`, `deliveredAt`
- [x] Webhook emission worker (BullMQ queue + processor): signs payload with HMAC-SHA256 + timestamp per the SDK's `constructEvent()` scheme (see `docs/vibefollow-sdk-implementation.md` §6 / §8)
- [x] Exponential backoff retry: 1m, 5m, 30m, 2h, 12h, 24h (6 attempts), then mark `delivery_failed`
- [x] REST endpoints: `POST/GET/PATCH/DELETE /api/projects/:projectId/webhook-endpoints`, `GET /api/projects/:projectId/webhook-endpoints/:id/deliveries`, `POST /api/projects/:projectId/webhook-endpoints/:id/deliveries/:deliveryId/redeliver`
- [x] Lifecycle event sources wired (Shipped 2026-05-17): `email.opened`, `email.clicked`, `email.bounced`, `email.replied`, `email.unsubscribed`

Frontend additions (Shipped 2026-05-17):

- [x] `<WebhooksPanel />` in `DevelopersSection`: list endpoints, add new (URL + event multi-select), reveal signing secret once, status pills
- [x] `<DeliveriesDrawer />`: per-endpoint side panel with last 50 deliveries, status, response body excerpt, redeliver button
- [ ] Test mode: when no real outbound webhook URL handy, dashboard has a "test endpoint" that records hits (for self-service smoke)

### Phase Dev3 — Defer until 5+ customers (no work today, just noted)

- Live event log (Redis ring buffer per project, ~1.5 days)
- `sk_test_` / `sk_live_` separation (DB migration + auth-guard branching, ~1 day)
- Scope picker on key creation (~2 hours once `IssueApiKeyDto` accepts `scopes`)

(MCP key UI was previously listed here as a deferment — corrected
2026-05-17, see §13. MCP is already shipped end-to-end and
`<McpKeysSection />` already manages those credentials in the
dashboard.)

## 10. Risks + edge cases

| Risk | Mitigation |
| --- | --- |
| Customer accidentally closes the reveal dialog before copying the plaintext | Close-on-outside-click + ESC are disabled; only explicit "I've saved it" button closes. Non-blocking toast on close warns they can create another. |
| Customer pastes the plaintext into chat or a public repo | UI explicitly labels the value as a secret; we can't prevent leak. Server-side: `lastUsedAt` lets the customer see the key was used from an unexpected location and revoke. |
| Race condition: revoke clicked twice quickly | Idempotent on backend (revoking an already-revoked key is a no-op or 404 — confirm controller behavior; if 404, frontend treats as success). |
| API key name collision (two keys with same name) | Backend allows it (no unique constraint). UI doesn't prevent. User can disambiguate via createdAt or last4. |
| `lastUsedAt` is `null` for a never-used key | UI renders "never" instead of a relative time. |
| Display synthesizes `sk_live_` prefix that doesn't match real key format | Until Dev3 prefix migration lands, real keys won't have `sk_live_` baked in. UI display is purely cosmetic — copy-to-clipboard copies only the masked form (`sk_live_•••• <last4>`), which is non-functional anyway. The plaintext copy in `<RevealKeyDialog />` copies the raw plaintext from `IssuedApiKey.plaintext`. |
| Customer expects to download a `.env` file with the key | Phase Dev1.5 enhancement — add "Download as .env" button next to copy-to-clipboard. ~10 min when there's demand. |
| Long-lived dashboard tabs miss revocations made elsewhere | Refetch keys on focus (existing pattern: `addEventListener('focus', …)` or `visibilitychange`). |
| Browser clipboard API blocked in some contexts | Fallback to a `<textarea readonly>` with auto-selection. |
| Test environment can't reach `/api/projects/:projectId/api-keys` | MSW handlers for all three endpoints in `apps/web/src/__tests__/msw-handlers.ts` (or whatever the existing pattern is). |

## 11. Open questions (1 minute each, before Dev1 code touches)

1. **Existing api-client pattern.** What does the rest of the dashboard use for authenticated fetch? (`apps/web/src/lib/api.ts`? something else?) The new `api-keys-client.ts` should mirror that pattern exactly — same error envelope handling, same cookie/CORS posture. Will grep before writing.
2. **Existing dialog/modal primitive.** What does `SendingDomainSection` use for confirmation dialogs? Reuse it; don't add a new one.
3. **Existing table primitive.** Does `KeyActionsSection` or `KnowledgeBaseSection` use a `<DataTable>` component or hand-rolled `<table>`? Match.
4. **"Coming soon" block — show or hide?** My pick: **show** — sets expectations, reduces support questions. But it's an editorial call.

## 12. After Phase Dev1 lands

1. **Manual smoke** — log into `app.vibefollow.com`, navigate to Settings, scroll to Developers, create a key, copy, verify it works against a `curl https://api.vibefollow.com/api/v1/events` request, revoke it, verify 401 next call.
2. **Documentation reference** — update the SDK's README.md to point at `app.vibefollow.com/projects/<id>/settings#developers` as the "where do I get an API key?" anchor.
3. **Backend follow-up tickets** (separate work, not blocked by Dev1):
   - TICK-keys-prefix-migration — add `keyPrefix` column to `ApiKey`, backfill `sk_live_`, expose in list response
   - TICK-keys-scope-input — accept `scopes: string[]` in `IssueApiKeyDto`
   - TICK-webhooks-backend — see Dev2 DoD
4. **Schedule Dev2** when the first webhook-asking customer materializes (could be days, could be months — defer real work).

End of plan.

## 13. 2026-05-17 — revision after first-customer feedback

Operator looked at a freshly-created project and reported:
> "I just created the project, why there are already two tokens?"
> "Why there are api keys and ingest api keys, what's the difference?"
> "When revoking the key remove it from the UI"

Root cause: the Settings → Integrations tab was rendering THREE
sections that all looked like "API keys":

| Section | Source | Filter |
| --- | --- | --- |
| `<DevelopersSection />` (new, this plan) | `components/settings/api-keys-panel.tsx` | **none — listed all key types** |
| `<ApiKeysSection />` (legacy, pre-existing) | `components/api-keys-section.tsx` | `keyType === 'ingest'` |
| `<McpKeysSection />` (pre-existing, real product surface) | `components/mcp-keys-section.tsx` | `keyType === 'mcp'` |

The new DevelopersSection's unfiltered list showed every key the
project had — one ingest "Default" (auto-issued in onboarding
step 4) + one mcp "Default" (auto-issued by McpKeysSection) — both
labeled identically with `sk_live_…last4`. Operator read them as
duplicates.

### Corrections to the plan

1. **[x] §0 locked decision 5 update.** Phase Dev1 scope for the new
   `DevelopersSection` is **ingest API keys only**. MCP key
   management stays in the pre-existing `<McpKeysSection />`,
   which is already a real product surface (not a deferment).
   *Verified 2026-05-17: settings.tsx renders both `<DevelopersSection />`
   and `<McpKeysSection />` as sibling sections on the Integrations tab.*
2. **[x] §4.2 `<ApiKeysPanel />` filter.** Component must filter to
   `keyType === 'ingest'` before display. Title and copy should
   match (e.g. "Ingest API keys / Keys your backend uses to call
   /v1/users and /v1/events").
   *Verified 2026-05-17: `developers-section.tsx` filters with
   `rows.filter((k) => k.keyType === 'ingest' && k.status === 'active')`
   before passing into `<ApiKeysPanel />`; panel copy reads "Keys
   your backend uses to call /v1/users and /v1/events." The plan
   said "Ingest API keys" for the title — shipped title is "API
   keys" because the section is already named "Developers" and the
   parent McpKeysSection sibling carries the disambiguating label.
   Minor copy drift, behaviour matches.*
3. **[x] §4.2 revoke behavior change.** On confirm-revoke, REMOVE the
   row from the visible list immediately. Revoked keys
   accumulating in the table caused operator confusion. Backend
   still persists them with `status='revoked'` for audit; the
   dashboard just doesn't display them.
   *Verified 2026-05-17: `api-keys-panel.tsx` `handleConfirmRevoke`
   does `keys.filter((k) => k.id !== revokeTarget.id)` optimistically
   and rolls back on error. The initial fetch in
   `developers-section.tsx` also filters `status === 'active'`, so a
   page refresh keeps revoked rows hidden.*
4. **[x] §12 follow-up — Delete legacy `ApiKeysSection`.** Dev1 agent's
   original report recommended this; postponed at the time to keep
   the merge surface small. Now safe to remove — `DevelopersSection`
   filtered to ingest covers the same role. `mcp-keys-section`
   stays because it's a real product surface.
   *Verified 2026-05-17: `apps/web/src/components/api-keys-section.tsx`
   no longer exists in the tree; `<McpKeysSection />` remains.*
5. **[x] §13 step-4-connect duplicate-issue fix.** `useEffect` in
   `apps/web/src/routes/onboarding/step-4-connect.tsx` issues a
   "Default" key on mount, gated only on
   `state.scratch.apiKeyToken` being absent. Scratch is cleared
   when the founder completes step 4 (`handleContinue` sets
   `apiKeyToken: undefined`), so any return visit to step 4 issues
   another "Default". Fix: pre-check `listApiKeys(projectId)` for
   an existing active ingest key; only auto-issue when none exists.
   *Verified 2026-05-17: step-4-connect.tsx now calls
   `listApiKeys(projectId)` first and short-circuits if
   `existing.some((k) => k.keyType === 'ingest' && k.status === 'active')`.*

### MCP — explicit non-deferment

MCP was incorrectly listed as a "Phase Dev3 deferment" in earlier
revisions. In reality MCP is shipped end-to-end:

- `services/mcp` — standalone npm package `@ai-followups/mcp` with
  `bin: ai-followups-mcp` (what customers wire into Claude Desktop)
- `services/api/src/modules/mcp-loopback` — backend endpoints
  `POST /api/internal/mcp/tools/:toolName` and `/resources/read`
- `services/api/src/modules/api-keys/mcp-key.controller.ts` —
  separate `/api/projects/:projectId/mcp-keys` REST endpoint
- `packages/mcp-tools` — shared tool / prompt / resource registry
- `mcp-key-auth.guard.ts` + `mcp-rate-limit.guard.ts` — auth + rate
  limiting (`MCP_RATE_LIMIT_KEY_PER_HOUR`, `MCP_RATE_LIMIT_TOOL_PER_MIN`)
- `<McpKeysSection />` — already-present dashboard UI for managing
  the credentials

If we ever fold MCP-key management into `DevelopersSection` it
would be as a SECOND named panel inside that section (alongside
the Ingest panel), not as a replacement. Until there's a reason
to move it, leave `<McpKeysSection />` as a sibling section on the
Integrations tab.

## 14. 2026-05-17 — recommendation for the three "Coming soon" items

After the §13 revision, the DevelopersSection still renders three
"Coming soon" bullets: webhook endpoints, live event log, and
sandbox / test mode. They're not interchangeable — each has a
distinct cost-benefit profile. Recommendation captured here
without surfacing to operators.

### 14.1 Webhook endpoints (outbound)

- **What it does:** vibefollow POSTs `email.opened` / `clicked` /
  `replied` / `bounced` / `unsubscribed` to a customer-configured URL.
- **Build cost:** 2–3 days backend (signing, retry queue, delivery
  log) + 1 day UI.
- **Ongoing cost:** High. Webhook delivery is a perpetual support
  category — flaky receivers, retry tuning, "why didn't it fire?".
- **Customer value:** Linear in customer sophistication. Solo
  founders don't need it; mid-market + CRM-integrators do.
- **Demand signal:** None yet, but the SDK now claims it.
- **Recommendation (REVISED 2026-05-17):** **Build now (parallel,
  2026-05-17).** `@vibefollow/sdk@1.0.0` is live on npm and its public
  surface advertises `webhooks.constructEvent()` for HMAC verification.
  Shipping the SDK with verification helpers but no emission backend
  is a credibility gap — customers wiring `constructEvent()` into
  their handler today get no events to verify. Emission lands in
  parallel with the docs site (§14.4) so the public docs page can
  point at a working endpoint on day one. See Phase Dev2 DoD in §9
  for the concrete checklist (Prisma models, BullMQ worker, retry
  policy, REST CRUD, `<WebhooksPanel />` + `<DeliveriesDrawer />`).

### 14.2 Live event log

- **What it does:** Show recent events the customer's backend has
  POSTed to `/v1/events`, with name + properties + timestamps.
- **Build cost:** ~2 hours. Backend already exists
  (`GET /api/projects/:id/onboarding/recent-events`); only the
  Settings → Developers UI panel needs wiring.
- **Ongoing cost:** Near-zero. Read-only SELECT with an existing
  `(projectId, occurredAt)` index.
- **Customer value:** Every first-time integrator within their
  first hour. Deflects "why isn't my event landing?" tickets.
- **Demand signal:** Implicit — the onboarding flow already shows a
  live tail because the team previously decided it's valuable.
- **Recommendation:** **Ship.** Cost / benefit is overwhelming.
  Two-hour effort to remove "Coming soon" copy and surface real data.
  Reuse the existing endpoint with a slightly extended window.

### 14.3 Sandbox / test mode (`sk_test_…`)

- **What it does:** Separate keys that route events to an isolated
  schema; customer CI can run without polluting prod data.
- **Build cost:** 1–2 weeks. DB migration (keyPrefix column),
  auth-guard branching, schema separation, dual-key UI, test-data
  cleanup policy.
- **Ongoing cost:** High. "Am I in test or live?" is the #1
  category of Stripe support volume; we'd inherit the same.
- **Customer value:** Negligible until enterprise tier. Solo
  founders don't need it.
- **Workaround that costs $0:** "Create a separate Vibefollow
  project for staging" — works for 95% of integration-test cases.
- **Recommendation:** **Defer hard.** Only build when an enterprise
  deal explicitly blocks on it. Document the per-project workaround
  for early customers.

### 14.4 Roll-up

| Item | Verdict | Trigger |
| --- | --- | --- |
| Live event log | **Ship soon** | Pure win, ~2 hours |
| Webhook endpoints | **Building now** (revised 2026-05-17) | SDK already advertises HMAC verification on npm; emission must follow |
| Docs site (Mintlify, `docs.vibefollow.com`) | **Building now** (added 2026-05-17) | Static Mintlify site under construction in parallel with the webhooks build; absorbs the "View full SDK README" outbound link and the public reference for webhook signing |
| Sandbox / test mode | Defer hard | Enterprise deal blocks on it |
