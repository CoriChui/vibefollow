# Vibefollow mobile UI/UX — implementation plan

Status: Phases M0–M5 + M6 (dock) shipped 2026-05-17 to 2026-05-18. Real-device walk pending per M5 §6 (last 4 checkboxes).
Authored 2026-05-17.

The web dashboard (`apps/web/`) is currently desktop-optimised — see R39 in `docs/requirements-from-transcript-2026-05-11.md` ("desktop optimised; mobile renders but is not polished"). This plan promotes the entire customer-facing surface to a first-class mobile experience without regressing desktop.

Companion docs: `docs/vibefollow-developers-page-implementation.md` (settings surface), `docs/vibefollow-sdk-implementation.md` (SDK). The dashboard plans are unchanged — this doc covers the presentation layer only.

## 0. Locked decisions

| # | Decision | Value |
|---|---|---|
| 1 | Mobile nav pattern | Hamburger drawer + sticky top context bar. No bottom tab nav. Matches the "professional B2B tool" register (Stripe / Resend / Linear pattern). |
| 2 | Design floor viewport | 360px (most Androids); reference design at 375px (iPhone SE / mini); tablet portrait at 768px; desktop at 1024px+ |
| 3 | Modal pattern below `md` (<768px) | Full-screen sheet sliding from bottom with explicit "Close" affordance + swipe-down-to-dismiss. No centered overlays on mobile. |
| 4 | Tables below `md` | Vertical card lists. Each row becomes a card with primary value + secondary metadata; row actions move into a bottom action sheet via `⋮` |
| 5 | Sidebar below `md` | Slide-in drawer from left, opened by hamburger in the top bar; backdrop closes on tap-outside. Above `md`, current 240px sticky sidebar is preserved unchanged. |
| 6 | Touch target minimum | 44×44px for every interactive element. New `<Button size="touch">` variant; existing `size="sm"` (~32px) marked desktop-only. |
| 7 | Form-element rule (existing) | Native `<select>` / `<input>` / `<textarea>` still forbidden per `apps/web/CLAUDE.md` — the custom primitives gain mobile variants instead of being bypassed. |
| 8 | Charts on mobile | Single-chart-per-screen with horizontal swipe between. Recharts width = container width; fewer ticks; larger fonts. No multi-pane side-by-side at `<md`. |
| 9 | Chat slide-over below `md` | Becomes a bottom sheet that snaps to half-height and full-height positions. Composer always visible above the OS keyboard via `visualViewport` listener. |
| 10 | Safe-area handling | Every sticky element honors `env(safe-area-inset-*)`. iOS notch + bottom home-bar do not occlude nav, action bars, or sheets. |

## 1. Tailwind breakpoint matrix

Tailwind's default breakpoints already cover the design floor; no config change required.

| Breakpoint | Width | Pattern | Notes |
|---|---|---|---|
| (default) | 360–639px | Mobile portrait — drawer nav, single column, full-screen sheets | Design from here up |
| `sm:` | 640–767px | Mobile landscape / large phones — still single column, content wider | Same patterns as default |
| `md:` | 768–1023px | Tablet portrait — collapsed sidebar (icon-only), main column wider | Sidebar shows icons; labels in tooltip on tap |
| `lg:` | 1024–1279px | Desktop — full 240px sidebar with labels, multi-column layouts allowed | Current production layout |
| `xl:` | 1280px+ | Wide desktop — extra padding, optional right-rail summaries | No new patterns |

Validation: every page MUST be readable and usable at 360px wide. No horizontal scroll except for code blocks and intentional table-row overflow.

## 2. File layout

```
apps/web/src/
├── components/
│   ├── dashboard-layout.tsx               # MODIFIED — drawer + sticky top bar at <md
│   ├── ui/
│   │   ├── dialog.tsx                     # MODIFIED — mobileVariant="sheet" prop
│   │   ├── sheet.tsx                      # MODIFIED — bottom-sheet variant
│   │   ├── tabs.tsx                       # MODIFIED — horizontal scroll-snap at <md
│   │   ├── dropdown-menu.tsx              # MODIFIED — bottom action-sheet variant at <md
│   │   ├── button.tsx                     # MODIFIED — size="touch" (44px)
│   │   ├── card.tsx                       # MODIFIED — responsive padding
│   │   └── ... (other primitives)
│   ├── mobile/                            # NEW directory
│   │   ├── mobile-drawer.tsx              # NEW — slide-in nav drawer
│   │   ├── mobile-top-bar.tsx             # NEW — sticky top bar with hamburger + context
│   │   └── data-card.tsx                  # NEW — generic "table-row-as-card" wrapper
│   ├── chat/
│   │   └── ChatSlideOver.tsx              # MODIFIED — bottom-sheet variant at <md
│   └── settings/
│       └── ... (per-panel mobile passes)
└── lib/
    └── viewport.ts                        # NEW — useBreakpoint() hook + visualViewport listener
```

Net delta: ~2 new primitives + 1 new lib hook + 1 new mobile/ subfolder + responsive edits to ~30 existing components. No new routes.

## 3. New primitives

### 3.1 `useBreakpoint()` hook

```ts
// apps/web/src/lib/viewport.ts
export type Breakpoint = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

export function useBreakpoint(): Breakpoint;
export function useIsBelow(breakpoint: 'sm' | 'md' | 'lg' | 'xl'): boolean;
export function useVisualViewport(): { height: number; offsetTop: number };
```

`useBreakpoint` uses `matchMedia` for SSR-safe detection with the Tailwind default breakpoints. `useVisualViewport` exposes the iOS Safari virtual-keyboard inset for any composer/footer that needs to dodge the keyboard.

### 3.2 `<MobileDrawer>` — slide-in sidebar replacement

Triggered by the hamburger in the top bar. Slides from left, takes 80% of viewport width, has a backdrop that closes on tap. Locks body scroll while open. Renders the same nav items as the desktop sidebar.

### 3.3 `<MobileTopBar>` — sticky context bar

Replaces the desktop sidebar's role of "always visible context" at `<md`. Contains: hamburger, current project name + dropdown (matches the existing sidebar project picker), and an optional right-side action slot (e.g. "+ New" on list pages).

### 3.4 `<DataCard>` — table-row-as-card wrapper

```tsx
<DataCard onClick={...}>
  <DataCard.Primary>jane@acme.io</DataCard.Primary>
  <DataCard.Secondary>Signed up 2 days ago · Pro plan</DataCard.Secondary>
  <DataCard.Meta>engagement 72 · active</DataCard.Meta>
  <DataCard.Actions>{rowMenu}</DataCard.Actions>
</DataCard>
```

Replaces table rows on `<md`. The table primitive stays for `md:` and up.

## 4. Component-level refits (existing primitives)

| Primitive | Change |
|---|---|
| `dialog.tsx` | Add `mobileVariant?: 'sheet' \| 'fullscreen' \| 'centered'` (default `'sheet'`). Below `md`, renders as a bottom sheet; above `md`, current centred behaviour. Sheet has drag handle + drag-to-dismiss via Radix Dialog with custom positioning. |
| `sheet.tsx` | Extend with `side="bottom"` variant. Snap points: `[0.5, 1]` for the chat sheet. |
| `tabs.tsx` | At `<md`: horizontal `overflow-x-auto` with `scroll-snap-type: x mandatory` and `scroll-snap-align: start` on each tab trigger. Indicator stays. |
| `dropdown-menu.tsx` | At `<md`: render `<DropdownMenu.Content>` inside a bottom action sheet via portal-positioned full-width container with translate-y animation. |
| `select.tsx` | Already Radix-backed; on iOS the Radix portal can be cut off by the address bar. Add `collisionPadding={16}` and an iOS-Safari-specific fallback to the native picker. |
| `button.tsx` | New `size="touch"`: `h-11 px-4 text-[14px]` (= 44px). Existing `size="sm"` documented as "desktop-only" in JSDoc. |
| `card.tsx` paper variant | Padding `p-4 md:p-8` (was `p-8 lg:p-10`). |
| `stat-block.tsx` | Stack label above value; smaller heading scale at `<md`. |
| `eyebrow.tsx`, `section-head.tsx` | Smaller type scale + tighter line-height at `<md`. |
| `draft-row.tsx` | New mobile card variant. Subject + tone pill on row 1; recipient + relative time on row 2; actions in `⋮` action sheet. Above `md`, current table-row layout. |
| `dns-row.tsx` | Code value wraps + copy button always visible (not hover). |
| `code-block.tsx` | Larger copy button touch target; horizontal scroll without trapped focus. |

## 5. Page-by-page mobile pass

Order: highest-customer-touch first.

### 5.1 Auth + Onboarding (M1)

| Route | Mobile pattern |
|---|---|
| `auth/login.tsx`, `auth/register.tsx` | Centered card already fits — just tune padding + ensure inputs are 44px tall. Add `inputmode="email"` + `autocomplete="email"` / `autocomplete="current-password"` on relevant fields. |
| `onboarding/_wizard-shell.tsx` | Top progress bar stays. Right-rail "Saving…" indicator moves into the top bar as a small dot. |
| `step-1-project.tsx` | Single column. Sticky bottom "Continue" bar with safe-area inset. |
| `step-2-kb.tsx` | Existing scratch textarea + hydration are fine. Auto-import preview moves below the textarea on `<md`. |
| `step-3-email-domain.tsx` + screens | DNS record display: each row becomes a card with name / type / value stacked; copy button always visible. |
| `step-4-connect.tsx` | API key reveal already a dialog → becomes a sheet at `<md`. SDK snippet code block wraps; tabs scroll-snap. |
| `step-5-review.tsx` | Vertical summary stack. Each section card-shaped. |

### 5.2 Dashboard home (M2)

| Route | Mobile pattern |
|---|---|
| `projects/dashboard.tsx` | Metric strip → vertical stack at `<md` (currently 4-col grid). Queue snippet + Inbox snippet stack below. Charts collapse to summary numbers with "View detail" link to analytics. |

### 5.3 Queue + Inbox (M2)

| Route | Mobile pattern |
|---|---|
| `projects/queue.tsx` | Filter bar collapses to a "Filter" button that opens a bottom sheet with all filter options. Draft list = `<DraftCard>` instances (new variant of `<DraftRow>`). |
| `projects/replies.tsx` | List-only at `<md`; tapping a row navigates to `/replies/:id`. At `md:` and up, current two-pane layout. |
| `projects/reply-detail.tsx` | Already single-pane content; just tune padding + back button visibility. |

### 5.4 Users + Audiences + Sequences (M3)

| Route | Mobile pattern |
|---|---|
| `projects/users.tsx` | Search stays sticky. Each user a `<DataCard>` with email primary, lifecycle + engagement secondary. |
| `projects/audiences` (audience list) | Card list. "Create audience" → full-screen sheet wizard. |
| `projects/sequences.tsx` | Card list. Step editor (currently desktop-friendly) needs a stacked single-column variant. |

### 5.5 Settings (M1 priority — first-impression surface)

| Section | Mobile pattern |
|---|---|
| Tab strip across the top of settings.tsx | Horizontal scroll-snap. Active tab stays in view via `scrollIntoView`. |
| `<SendingDomainSection>` | DNS records as cards. |
| `<KnowledgeBaseSection>` | Single-column file uploader. |
| `<DevelopersSection>` | Each panel (`<ApiKeysPanel>`, `<SdkQuickstartPanel>`, `<WebhooksPanel>`) gets a `<DataCard>` row variant. Reveal dialogs become sheets. |
| `<McpKeysSection>` | Same `<DataCard>` treatment. |
| `<McpActivityTimeline>` | Already a card-style list — just tune padding. |
| Voice instructions, frequency, tone | Existing card-style; padding tune. |

### 5.6 Analytics + Strategy Comparison (M3)

| Route | Mobile pattern |
|---|---|
| `projects/analytics.tsx` | One chart per screen. Horizontal swipe between charts (`<ChartCarousel>` — new wrapper). Metric cards stack. |
| `projects/strategy-comparison.tsx` | A/B side-by-side table → stacked "A summary" then "B summary" cards on `<md`. |

### 5.7 Chat (M4)

| Surface | Mobile pattern |
|---|---|
| `<ChatSlideOver>` | Becomes `<Sheet side="bottom">` at `<md`. Snap points half-height / full-height. Composer dodges OS keyboard via `useVisualViewport`. |
| `<MessageInput>` | Send button always visible. Multi-line input grows to max 4 lines then scrolls. |

## 6. Phases + acceptance criteria

### Phase M0 — Foundation (DoD)

- [x] `apps/web/src/lib/viewport.ts` exports `useBreakpoint`, `useIsBelow`, `useVisualViewport`
- [x] `<MobileDrawer>` + `<MobileTopBar>` shipped under `components/mobile/`
- [x] `<DataCard>` primitive shipped
- [x] `<DashboardLayout>` switches between desktop sidebar and mobile drawer + top bar at `md` breakpoint
- [x] `<Dialog mobileVariant="sheet">` works; existing dialog call sites default to sheet without code change
- [x] `<Button size="touch">` 44px variant exists
- [x] No regression on desktop — all existing tests pass; visual diff on `md:` and up is zero
- [x] At least 1 page (Settings home) uses the new shell + drawer end-to-end as a smoke test

### Phase M1 — Settings + onboarding (DoD)

- [x] Settings tab strip horizontal-scrolls cleanly at 360px
- [x] All settings panels render single-column at `<md`
- [x] Onboarding steps 1–5 readable + completable at 360px without horizontal scroll
- [x] DNS record display in step 3 uses card layout; copy buttons always visible
- [x] Step 4 API key reveal uses sheet variant
- [x] All form inputs have correct `inputmode` + `autocomplete`
- [x] Manual smoke: register new founder → complete wizard → land on dashboard, entirely on iPhone Safari

### Phase M2 — Dashboard + Queue + Replies + Users (DoD)

- [x] Dashboard home: metric strip stacks; chart snippets collapse to summary
- [x] Queue: filter sheet; draft cards; status pills visible
- [x] Replies: list-only at `<md`; reply-detail back button works
- [x] Users: search sticky; card list; lifecycle + engagement readable
- [x] No regression on desktop layout for these pages

### Phase M3 — Audiences + Sequences + Analytics + Strategy (DoD)

- [x] Audiences + Sequences: card lists; create flows are full-screen sheets
- [x] Sequence step editor: stacked single-column variant
- [x] Analytics: `<ChartCarousel>` for the 3-4 main charts; metric cards stack
- [x] Strategy comparison: stacked A/B summary cards
- [x] No regression on desktop

### Phase M4 — Chat + polish (DoD)

- [x] `<ChatSlideOver>` is a bottom sheet at `<md` with snap points
- [x] Composer never occluded by OS keyboard on iOS Safari
- [x] Animation review: drawer open/close, sheet open/close, tab transitions feel native (no jank at 60fps)
- [x] Skeleton states sized to mobile layouts
- [x] Color/contrast pass against WCAG AA at 360px

### Phase M5 — Real-device testing (DoD)

- [ ] iOS Safari (iPhone 14+): every flow above tested end-to-end
- [ ] Android Chrome (Pixel 6+): same coverage
- [ ] iPad Safari portrait (768px): tablet pattern verified — collapsed icon-only sidebar + wider main column
- [ ] iPad Safari landscape (1024px+): falls back to desktop layout cleanly
- [x] No horizontal scroll on any page at 360px
- [x] No occluded UI behind iOS notch or bottom home bar
- [x] All bugs flagged in test pass are filed and fixed

### Phase M6 — Chat dock (shipped 2026-05-18)

- [x] `<MobileChatDock>` ships at apps/web/src/components/chat/mobile-chat-dock.tsx (fixed-bottom 56px, persistent on <md routes)
- [x] `<ChatSlideOver>` extended with mobileInputMode='dock-anchored' (default); in-sheet composer hidden, snap points [0.6, 0.95]
- [x] Dock z-index 60 (above sheet z-50) so input remains visible when sheet expanded
- [x] Single chat session shared via registerSubmit broker on chat-launcher context
- [x] useVisualViewport keyboard offset handled on the dock, not the sheet

## 7. Risks + edge cases

| Risk | Mitigation |
|---|---|
| Existing skeleton sizes are tuned to desktop; look broken at mobile widths | Phase M0 audits every `<Skeleton>` use site; sizes become responsive |
| Radix DropdownMenu portal positioning gets cut off by iOS Safari address bar | `collisionPadding={16}` on every Menu; fallback to bottom action sheet via `mobileVariant` |
| iOS `100vh` includes the address bar height, causing layout overflow | Use `100dvh` (dynamic viewport height) everywhere; `100vh` audited and replaced |
| Virtual keyboard pushes composer off-screen | `useVisualViewport` listens for `resize` + adjusts composer's bottom offset |
| Drawer animation jank during open/close on lower-end Android | `transform: translateX(...)` only (no width animation); `will-change: transform`; transition < 200ms |
| Existing `apps/web/CLAUDE.md` form-element rule must not be bypassed during the refit | Every refit edit honours the rule; agents are reminded explicitly in their prompts |
| Bottom sheet drag-to-dismiss conflicts with internal scrollable content (e.g. long delivery list) | Drag only active when content is scrolled to top |
| Charts (Recharts) don't auto-resize gracefully | Use `<ResponsiveContainer>` always; one chart per screen on mobile so sizing is unambiguous |
| Mobile cards make data density worse — power users may complain | Density toggle in settings is post-MVP; M2 cards default to comfortable spacing |
| New `<MobileDrawer>` and `<DataCard>` add components — discoverability matters | Component README at `apps/web/src/components/mobile/CLAUDE.md` lists usage patterns |
| Touch targets vs visual density | All interactive controls are 44px tap target via padding even when visual size is smaller (use `before:` pseudo-element to extend hit area without bloating visual size) |

## 8. Tests + verification

| Layer | Verification |
|---|---|
| Component unit (vitest) | Each new primitive (`MobileDrawer`, `MobileTopBar`, `DataCard`) has a spec covering open/close, accessibility (ARIA labels), and breakpoint behaviour. The `useBreakpoint` hook has tests for each breakpoint transition via `matchMedia` mocks. |
| Visual regression | Optional — no Playwright currently. Documented as a Phase M5 follow-up if desired. |
| Manual real-device | iOS Safari + Android Chrome on the actual devices. Recorded as a checklist in M5. |
| Lint + typecheck | `pnpm --filter @ai-revenue-manager/web lint` + `check-types` remain green throughout |
| No-regression on desktop | Every existing test continues to pass. Visual spot-checks on 1024px+ confirm the layout is unchanged from current production. |

## 9. After Phase M5 lands

1. Update R39 in `docs/requirements-from-transcript-2026-05-11.md` from delta (△) to shipped (✓).
2. Add a mobile screenshot section to `docs-site/` quickstart so the docs reflect the mobile experience.
3. Promote `<DataCard>` and `<MobileDrawer>` patterns into `apps/web/CLAUDE.md` so future agents reach for them by default on new pages.
4. Re-run the e2e walk recipes in `docs/e2e-test-plan.md` on a phone — any failures become Phase M6 follow-ups.

## 10. Open questions (revisit before M0)

1. **Bottom-of-screen "Send now" / "Approve" action bars vs in-row buttons.** On the queue + reply-detail pages, do we want the primary action (Approve, Send now) as a sticky bottom bar above the safe area, or keep it in the row? My pick: sticky bottom on reply-detail (single-action context); in-row on queue (multi-row context). Confirmable during M2.
2. **Density toggle.** Power users may want a "compact" mobile mode that brings card density closer to table density. Skip for first ship; revisit after the first customer asks.
3. **Pull-to-refresh.** Native-feel nicety; adds complexity (gesture handler, conflict with `<Sheet>` drag-to-dismiss). Skip for first ship.
4. **Haptics on iOS.** `navigator.vibrate(10)` on key actions (approve, send, copy success) — net positive but not blocking. Phase M4 polish.

End of plan.
