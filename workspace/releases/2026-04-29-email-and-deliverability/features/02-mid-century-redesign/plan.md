# Plan — feature 02-mid-century-redesign

**Feature:** Mid-Century Modern visual redesign — full founder-facing app
**Release:** 2026-04-29-email-and-deliverability
**Generated:** 2026-05-01T11:32:00Z
**Plan model:** opus (orchestrator-written; research skipped — mockup IS the spec)
**Worktree:** `../.ai-followups-worktrees/02-mid-century-redesign`
**Branch:** `feature/02-mid-century-redesign`
**branch_point:** `627752b08a420233120b01f126568ba90c57dd93`

## Source of truth

The visual specification is the static HTML mockup
`apps/web/public/mockups/17-mid-century-modern.html` (1607 lines, copied
into the worktree). Every design token, component variant, layout grid,
and copy-voice choice in this plan derives from that file. When the
mockup and this plan disagree, the mockup wins — fix the plan.

## Aesthetic vision (one sentence)

Atomic-age 1957 paper-cut applied to a 2026 B2B founder dashboard:
warm cream paper grain, charcoal 1.5px borders, Fraunces serif display
with optical-size + SOFT axes, DM Sans body, DM Mono for data, and
bold orange / deep teal accents on pill-shaped controls.

## Decomposition summary

5 tasks, mostly linear with one parallel fan-out at task 3/4:

```
1. tokens-and-fonts ─► 2. ui-primitives-and-shell ─┬─► 3. onboarding-flow
                                                   │
                                                   ├─► 4. projects-pages
                                                   │
                                                   └─► 5. auth-misc-and-tests
```

Tasks 3, 4, 5 can be assigned to parallel teammates after task 2 lands.

```yaml
# plan output
tasks:
  - id: tokens-and-fonts
    title: "Design tokens — Tailwind config, CSS variables, Fraunces/DM Sans/DM Mono"
    description: |
      Foundation task. Establish the Mid-Century Modern design-token
      system that every other task consumes.

      ── Tailwind config (apps/web/tailwind.config.ts) ──
      Extend `theme.extend` with:

        colors:
          orange:        { DEFAULT: '#E8743C', deep: '#C95824' }
          teal:          { DEFAULT: '#4A7C7E', deep: '#355E60' }
          cream:         { DEFAULT: '#F5EBD8', warm: '#EFE2C9', deep: '#E8D9BB' }
          paper:         '#FAF4E5'
          charcoal:      { DEFAULT: '#1F1A14', soft: '#3A332B' }
          mustard:       '#D4A53A'
          rust:          '#B14F2B'
          line:          'rgb(31 26 20 / 0.14)'
          line-strong:   'rgb(31 26 20 / 0.32)'

        fontFamily:
          serif:  ['Fraunces', 'Georgia', 'serif']
          sans:   ['"DM Sans"', 'system-ui', 'sans-serif']
          mono:   ['"DM Mono"', 'ui-monospace', 'monospace']

        borderWidth:
          1.5: '1.5px'

        borderRadius:
          pill: '9999px'      # alias for buttons / tabs
          card: '18px'        # cards
          card-lg: '22px'     # onboarding card
          chip: '14px'        # toolbars

        spacing (extend):
          s-1: '4px',  s-2: '8px',  s-3: '12px', s-4: '16px',
          s-5: '24px', s-6: '32px', s-7: '48px', s-8: '64px',
          s-9: '96px'

        boxShadow:
          stamp: '4px 4px 0 #1F1A14'      # mid-century pressed look
          stamp-orange: '4px 4px 0 #C95824'

      Keep existing shadcn defaults under their original keys so
      unmodified shadcn primitives still compile — only ADD, don't
      replace.

      ── globals.css (apps/web/src/styles/globals.css) ──
      At the top of the file (after the @import 'tailwindcss/...' lines
      and before the @layer base block), add the Google Fonts preconnect
      via the index.html change (below) — do NOT use @import in CSS for
      fonts; use a <link> in index.html for performance.

      Replace the existing `:root` token block (light theme) with
      mid-century equivalents that map shadcn semantic tokens to the
      new palette:

        --background:           45 56% 90%;   /* cream  */
        --foreground:           38 25% 10%;   /* charcoal */
        --card:                 41 64% 94%;   /* paper */
        --card-foreground:      38 25% 10%;
        --primary:              38 25% 10%;   /* charcoal */
        --primary-foreground:   45 56% 90%;   /* cream */
        --secondary:            45 56% 90%;   /* cream-warm */
        --secondary-foreground: 38 25% 10%;
        --accent:               17 78% 57%;   /* orange */
        --accent-foreground:    45 56% 90%;
        --destructive:          15 62% 43%;   /* rust */
        --muted:                40 35% 84%;   /* cream-deep */
        --muted-foreground:     30 13% 26%;   /* charcoal-soft */
        --border:               31 26 20 / 0.14;
        --input:                31 26 20 / 0.32;
        --ring:                 17 78% 57%;   /* orange focus */
        --radius:               18px;

      (HSL values — convert hexes accurately; the comments above are
      the source palette names.)

      Remove the dark-theme `.dark` block — this product does not ship
      a dark theme in MVP. Leaving the empty selector is fine; just don't
      maintain mid-century-equivalent dark tokens.

      Add a `@layer base` rule on `body`:
        - background-color: hsl(var(--background));
        - background-image: 4-stop radial-gradient paper-grain mix
          exactly per mockup lines 58–65 (four radial-gradients at
          (13% 17%), (67% 81%), (88% 23%), (31% 77%) with rust /
          teal tints at 0.04–0.05 opacity, sized 7px / 11px / 13px / 17px).
        - font-family: theme('fontFamily.sans');
        - color: hsl(var(--foreground));
        - text-rendering: optimizeLegibility;
        - -webkit-font-smoothing: antialiased.

      Add font-variation-settings utilities for Fraunces optical-size
      + SOFT axes, exposed as `font-fraunces-display` (opsz 144, SOFT 0)
      and `font-fraunces-display-soft` (opsz 144, SOFT 100) — used by
      every italic <em> in headlines per the mockup.

      ── Fonts (apps/web/index.html) ──
      Add the three preconnects + the Google Fonts stylesheet link
      verbatim from mockup lines 7–9:

        <link rel="preconnect" href="https://fonts.googleapis.com">
        <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
        <link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,400;9..144,500;9..144,700;9..144,900&family=DM+Sans:wght@400;500;700&family=DM+Mono:wght@400;500&display=swap" rel="stylesheet">

      Update <title> to "AI Revenue Manager".

      ── Verification (this task) ──
      - `pnpm --filter @ai-revenue-manager/web check-types` passes.
      - `pnpm --filter @ai-revenue-manager/web lint` passes.
      - Running `pnpm --filter @ai-revenue-manager/web build` produces
        no Tailwind warnings about unknown utilities.
      - The dev server (or a local build preview) renders the
        existing /auth/login page with cream background, Fraunces-able
        headings (no actual heading rewrites yet — verifying tokens
        are wired). Background paper-grain visible.
    files:
      - apps/web/tailwind.config.ts
      - apps/web/src/styles/globals.css
      - apps/web/index.html
    depends_on: []
    verification: |
      - typecheck passes
      - lint passes
      - production build succeeds with zero unknown-utility warnings
      - new tokens (`bg-cream`, `text-charcoal`, `border-1.5`,
        `font-serif` resolving to Fraunces, `shadow-stamp`) all resolve
        to the spec'd values via `pnpm tailwindcss --content … --postcss …`
        smoke or by inspecting computed styles in a running dev server.
    test_spec: |
      - No new unit tests required for this task — token plumbing is
        validated by the build + visual smoke. (Component tests in
        later tasks will exercise the tokens through real DOM.)
    intake_ref: "mockup §global-styles, §atomic-age-palette"
    constraints:
      - "Add tokens, do not remove existing shadcn keys — unmodified primitives must still compile."
      - "No dark theme in MVP — leave the .dark selector empty, don't synthesize an inverse palette."
      - "Fonts loaded via index.html <link>, NOT CSS @import (performance)."

  - id: ui-primitives-and-shell
    title: "Update Button/Badge/Card; add Pill/StatBlock/FreqCard/DnsRow/DraftRow/ToneCard/EmptyCard; redesign DashboardLayout + nav"
    description: |
      Ship every reusable primitive the page tasks (3/4/5) will consume,
      plus the global app shell.

      ── apps/web/src/components/ui/button.tsx ──
      Rewrite variants via `class-variance-authority` to match mockup
      .btn classes:

        default       → border-1.5 border-charcoal bg-cream text-charcoal
                        rounded-pill font-medium hover:bg-cream-deep
        primary       → bg-charcoal text-cream border-1.5 border-charcoal
                        rounded-pill hover:bg-charcoal-soft     (mockup .btn-primary)
        orange        → bg-orange text-cream border-1.5 border-orange-deep
                        rounded-pill hover:bg-orange-deep        (mockup .btn-orange)
        ghost         → no border, hover:bg-cream-warm
        link          → unchanged

      Sizes:
        sm  → px-3 py-1.5 text-xs (toolbar buttons, chip-style)
        md  → px-4 py-2   text-sm (default)
        lg  → px-5 py-2.5 text-base
        icon → 36×36 grid place-items-center

      Keep the `asChild` prop and Radix Slot integration — required by
      existing routes (e.g., login uses Button asChild with <Link>).

      ── apps/web/src/components/ui/badge.tsx ──
      Repurpose Badge as **Pill** semantic — visual matches mockup
      .pill: rounded-pill, border-1.5, uppercase letterspaced text-xs,
      6px dot prefix via ::before. Variants:

        pending   → text-rust border-rust bg-orange/8     dot: orange
        approved  → text-teal-deep border-teal bg-teal/8  dot: teal
        sent      → text-charcoal border-charcoal bg-cream-deep
                                                          dot: charcoal
        skipped   → text-charcoal-soft border-line-strong bg-transparent
                                                          dot: charcoal-soft

      Keep `Badge` exported as alias for backward compat.

      ── apps/web/src/components/ui/card.tsx ──
      Update Card to render with bg-paper border-1.5 border-charcoal
      rounded-card by default. Add CardVariant:
        - paper (default — mockup .reply-card, .draft-list)
        - cream (mockup .onboard-card with rounded-card-lg)
        - warm (mockup .reasoning-card, .action-card with bg-cream-warm)
        - dark (mockup .tone-card — bg-charcoal text-cream + orange
          radial-gradient ::before per mockup lines 685–693)
      CardHeader / CardContent / CardFooter retained but restyled with
      mockup paddings.

      ── apps/web/src/components/ui/eyebrow.tsx (NEW) ──
      Tiny component for the mockup .eyebrow: monospace 11px,
      uppercase 0.22em letterspace, rust color, optional ::before
      28px-line. Props: `variant?: 'rule' | 'arrow' | 'none'` and
      `tone?: 'rust' | 'teal'`.

      ── apps/web/src/components/ui/section-head.tsx (NEW) ──
      Wraps the mockup .section-head: section-num eyebrow + Fraunces
      title (with <em> orange italic support via children) + right-aligned
      sub. Props: `eyebrow`, `title` (ReactNode for em), `sub`.

      ── apps/web/src/components/ui/stat-block.tsx (NEW) ──
      Mockup .stat: left charcoal 2.5px border-l, Fraunces 28px
      teal-deep number, uppercase 12px label.

      ── apps/web/src/components/ui/freq-card.tsx (NEW) ──
      Mockup .freq-card with selected state. Radio dot, Fraunces 22px
      name, mono mini-num, body. `selected` prop swaps to bg-orange
      text-cream + shadow-stamp.

      ── apps/web/src/components/ui/dns-row.tsx (NEW) ──
      Mockup .dns-row: 80px / 1fr / 130px / 110px grid. mono types,
      teal-deep record names, copy-btn (defined inline).

      ── apps/web/src/components/ui/draft-row.tsx (NEW) ──
      Mockup .draft-row: 220px / 1fr / 110px / 110px / 90px grid.
      Recipient (avatar + name + email), serif subject, Pill, countdown
      block, confidence bar + number. `expanded` prop renders the
      .draft-expanded body-preview + reasoning-card layout.

      ── apps/web/src/components/ui/tone-card.tsx (NEW) ──
      Mockup .tone-card. Uses Card variant=dark.

      ── apps/web/src/components/ui/empty-card.tsx (NEW) ──
      Mockup .empty-card. dashed border, drift animation slot for SVG
      illustration.

      ── apps/web/src/components/icons/atom-mark.tsx (NEW) ──
      The atomic logo from mockup lines 1073–1078 — three orbiting
      ellipses + nucleus. Props: `size?: number` (default 36),
      `animated?: boolean` (default true on >=md). Use Tailwind
      `motion-safe:animate-*` for the orbit / pulse animations
      (define keyframes in tailwind.config.ts: orbit, orbit-rev, pulse,
      drift exactly per mockup lines 261–276).

      ── apps/web/src/components/icons/bird-mark.tsx (NEW) ──
      Charley-Harper bird from mockup lines 1168–1177 + 1568–1574.
      Props: `size?: number`, `pose?: 'fly' | 'perch'`.

      ── apps/web/src/components/icons/starburst.tsx (NEW) ──
      Starburst divider symbol from mockup lines 1545–1553.

      ── apps/web/src/components/dashboard-layout.tsx ──
      Rewrite to mockup .nav structure (lines 1069–1102):
        - <nav> with border-b-1.5 border-charcoal, bg-cream
        - .nav-inner: AtomMark logo + serif "AI Revenue Manager" wordmark
          (no period flavor — drop "Atomic Suite · 1957" sub-text;
          show project slug as the small line via WorkspaceSwitcher)
        - WorkspaceSwitcher pill (existing component, restyled with
          1.5 charcoal border + cream-warm bg + orange-cream avatar)
        - NavLinks: Queue / Replies / Users / Analytics / Settings as
          rounded-pill links; .active = bg-charcoal text-cream
        - Right user avatar in 36×36 teal circle with charcoal border.

      The existing `dashboard-layout.test.tsx` will need updating — it
      asserts on prior class-name structure. Update assertions to match
      new structure (this task ships test updates alongside).

      ── Verification ──
      - All ui/* unit tests still pass (or are updated in this task).
      - Storybook-style smoke: `pnpm --filter @ai-revenue-manager/web dev`
        renders /auth/login (untouched route) without errors. The
        dashboard layout test renders nav with new links.
      - typecheck + lint pass.
    files:
      - apps/web/src/components/ui/button.tsx
      - apps/web/src/components/ui/badge.tsx
      - apps/web/src/components/ui/card.tsx
      - apps/web/src/components/ui/eyebrow.tsx
      - apps/web/src/components/ui/section-head.tsx
      - apps/web/src/components/ui/stat-block.tsx
      - apps/web/src/components/ui/freq-card.tsx
      - apps/web/src/components/ui/dns-row.tsx
      - apps/web/src/components/ui/draft-row.tsx
      - apps/web/src/components/ui/tone-card.tsx
      - apps/web/src/components/ui/empty-card.tsx
      - apps/web/src/components/icons/atom-mark.tsx
      - apps/web/src/components/icons/bird-mark.tsx
      - apps/web/src/components/icons/starburst.tsx
      - apps/web/src/components/dashboard-layout.tsx
      - apps/web/src/components/dashboard-layout.test.tsx
    depends_on:
      - tokens-and-fonts
    verification: |
      - typecheck + lint pass.
      - dashboard-layout.test passes with updated assertions.
      - All new components export from ui/* and render without runtime
        errors (verified by importing them in a throwaway smoke route
        OR by using them in the redesigned pages in tasks 3-5).
    test_spec: |
      - dashboard-layout.test.tsx updated to assert: AtomMark logo
        present, "AI Revenue Manager" wordmark, 5 nav links (Queue/
        Replies/Users/Analytics/Settings), workspace pill renders
        project name, active link styled bg-charcoal text-cream.
      - One snapshot-style test per new primitive is OPTIONAL — skip
        unless snapshot infrastructure already exists.
    intake_ref: "mockup §nav, §queue, §reply-detail, §domain, §onboarding"
    constraints:
      - "Keep Button.asChild support — login/register routes use it."
      - "Pill component must accept the same children API as old Badge so swap is mechanical."
      - "Animations gated behind motion-safe: variant for prefers-reduced-motion users."

  - id: onboarding-flow
    title: "Redesign onboarding shell + 8 steps in mid-century language"
    description: |
      Apply the new tokens, primitives, and copy voice to the onboarding
      flow. Information architecture and form fields stay identical —
      this is a visual + copy refresh.

      ── apps/web/src/routes/onboarding/_wizard-shell.tsx ──
      Frame every step inside an .onboard-card layout:
        - Card variant=cream rounded-card-lg bg-paper border-1.5 charcoal
        - top-right ornament: concentric circles SVG (mockup lines 1487–1498)
          via a new <BgOrnament /> stub — keep simple, single SVG
        - eyebrow "↳ Step 0X / 08 — {step name}"
        - h2 Fraunces 42px with orange <em> for one keyword
        - sub paragraph
        - {children} — the step's form
        - footer: step-dots row (mockup lines 969–981; .done teal,
          .current orange pill 22px, others cream-deep) + Back/Continue
          buttons (orange = primary forward action, cream = back).

      Step copy (drop period flavor; keep conversational voice):

        Step 1 — Project
          eyebrow: "Step 01 / 08 — Project"
          title: "What are we sending <em>for</em>?"
          sub: "We'll personalize every email with this — make it the name your customers already know."

        Step 2 — Site read
          eyebrow: "Step 02 / 08 — Site read"
          title: "Tell us where to <em>look</em>."
          sub: "We'll skim your homepage and pricing to ground the AI in your real positioning. You can edit anything we get wrong."

        Step 3 — Knowledge base
          eyebrow: "Step 03 / 08 — Knowledge base"
          title: "Feed it your <em>house style</em>."
          sub: "Drop in PDFs, URLs, or pasted notes. The AI cites these when it writes — never invents what isn't here."

        Step 4 — Key actions
          eyebrow: "Step 04 / 08 — Key actions"
          title: "Which moves <em>matter</em>?"
          sub: "Pick the 3–5 actions that signal a user is converting. We'll build the lifecycle around them."

        Step 5 — Frequency
          eyebrow: "Step 05 / 08 — Sending cadence"
          title: "Pick your <em>tempo</em>."
          sub: "How chatty should your AI Revenue Manager be? You can change this any time. We respect quiet hours and per-user fatigue limits regardless."
          (Body uses three FreqCards — Conservative, Balanced (selected
          default), Aggressive — with copy verbatim from mockup
          lines 1505–1522.)

        Step 6 — Email domain (with sub-screens)
          eyebrow: "Step 06 / 08 — Sending domain"
          title: "Mail from <em>your</em> own letterhead."
          screen-domain: domain entry form with the new Input style.
          screen-dns: DnsRow rows per the mockup .dns-table (lines 1442–1470),
            with copy-btn pattern.
          screen-trial: pre-verification fallback explaining the
            <slug>.send.aifollowups.com test-send subdomain — Card
            variant=warm, eyebrow "Test sends only".

        Step 7 — API key
          eyebrow: "Step 07 / 08 — API key"
          title: "Wire it into your <em>backend</em>."
          sub: "Two endpoints, one secret. Snippet below in your stack of choice."

        Step 8 — Test email
          eyebrow: "Step 08 / 08 — Send a test"
          title: "Send one to <em>yourself</em>."
          sub: "We'll fire a real draft against this address so you can see what your customers will receive."

      Keep all existing handlers, react-hook-form schemas, and TanStack
      Router action exports unchanged. Only swap presentation.

      ── Tests ──
      Update the changed tests:
        - step-2-site-read.test.tsx
        - step-3-kb.test.tsx
        - step-7-api-key.test.tsx
      to match new copy + structure. Use textContent-based assertions
      where copy changed; use role/label queries (Testing Library) for
      structural assertions to avoid brittleness. No assertion on
      Tailwind class names.
    files:
      - apps/web/src/routes/onboarding/_wizard-shell.tsx
      - apps/web/src/routes/onboarding/step-1-project.tsx
      - apps/web/src/routes/onboarding/step-2-site-read.tsx
      - apps/web/src/routes/onboarding/step-3-kb.tsx
      - apps/web/src/routes/onboarding/step-4-key-actions.tsx
      - apps/web/src/routes/onboarding/step-5-frequency.tsx
      - apps/web/src/routes/onboarding/step-6-email-domain.tsx
      - apps/web/src/routes/onboarding/step-6/screen-domain.tsx
      - apps/web/src/routes/onboarding/step-6/screen-dns.tsx
      - apps/web/src/routes/onboarding/step-6/screen-trial.tsx
      - apps/web/src/routes/onboarding/step-7-api-key.tsx
      - apps/web/src/routes/onboarding/step-8-test-email.tsx
      - apps/web/src/routes/onboarding/step-2-site-read.test.tsx
      - apps/web/src/routes/onboarding/step-3-kb.test.tsx
      - apps/web/src/routes/onboarding/step-7-api-key.test.tsx
    depends_on:
      - ui-primitives-and-shell
    verification: |
      - typecheck + lint pass.
      - All onboarding tests pass.
      - Manual smoke: `pnpm --filter @ai-revenue-manager/web dev`,
        click through onboarding 1→8 — every step renders without
        runtime errors, form submission still works (data flows
        unchanged).
    test_spec: |
      - Existing onboarding tests retained, assertions updated to new
        copy where copy changed.
      - No new tests introduced.
    intake_ref: "mockup §onboarding; CLAUDE.md draft-lifecycle"
    constraints:
      - "Form fields, validation rules, and API calls are UNCHANGED — visual + copy only."
      - "Keep step numbering 1–8; mockup says step 4 but the app has cadence at step 5 — that's correct."

  - id: projects-pages
    title: "Redesign projects/* — index hero, queue, replies, reply-detail, users, analytics, settings"
    description: |
      Apply the new design language to every founder-facing project
      page. This is the largest visual surface and the most
      data-intensive — preserve every existing data binding and route
      handler.

      ── apps/web/src/routes/projects/index.tsx ──
      Replace current view with the mockup .hero (lines 1104–1193):
        - eyebrow showing today's date in long form ("Tuesday · 14 May 2026"
          — computed from current date via Luxon `apps/web/src/lib/date-utils.ts`).
        - h1 Fraunces 78px: "Your <em>autonomous</em> revenue manager."
          (em = orange italic with SOFT 100). Copy is fixed; do not
          inject project name here — that lives in the workspace pill.
        - hero-sub paragraph: live-data-driven summary of pending drafts,
          replies, and queued sends ("Twelve drafts queued for review.
          Six will auto-send before lunch. Three replies waiting on
          your tone — one of them is rather warm."). Pull counts from
          existing project data; only render counts that are real.
        - StatBlock row: 30-day sent, reply rate, pipeline influenced
          (use existing analytics aggregations; if a metric is null,
          render "—" rather than fabricating).
        - hero-art: SVG composition from mockup lines 1130–1189
          (paper-cut panels + teal half-circle + mustard sun rays +
          atomic orbits + boomerang + bird + starburst). Move into
          a single `<HeroArt />` component file under
          apps/web/src/components/marketing/hero-art.tsx.

      ── apps/web/src/routes/projects/queue.tsx ──
      Section structure from mockup lines 1196–1363:
        - SectionHead: "§ 01 — Draft Queue" eyebrow, "Six drafts waiting
          on <em>your nod</em>." title (count derived from data), sub.
        - Toolbar (Card-like cream-warm chip 1.5px border):
          tabs Pending / Auto-sent / Approved / Skipped with counts;
          right-aligned Filter button (cream) + "+ New campaign" button (orange).
        - DraftList: vertical stack of DraftRow components. The first
          row of the active tab opens .expanded by default (matches
          mockup), showing body-preview + reasoning-card with three
          action buttons (Approve & send / Edit / Skip).

      ── apps/web/src/routes/projects/replies.tsx ──
      List of inbound replies styled as a thread index — DraftRow-like
      rows (or new ReplyRow if cleaner) with: avatar + name, subject,
      tone Pill (warm/neutral/cool), received timestamp. Click → reply-detail.

      ── apps/web/src/routes/projects/reply-detail.tsx ──
      Two-column grid (1.4fr / 1fr) per mockup lines 1376–1421:
        - left: Card variant=paper with reply-header (avatar + name +
          email + time), serif subject, body paragraphs.
        - right column: ToneCard (Card variant=dark) with classification
          headline + 7-bar tone-meter + explanation; ActionCard below
          with suggested next move + 3 buttons (Open compose / Mark
          handled / Pause sequence).

      ── apps/web/src/routes/projects/users.tsx ──
      Table styled with the new tokens — DataTable-like layout, charcoal
      borders, Pill for lifecycle stage, mono for engagement score.
      Keep existing filters/columns.

      ── apps/web/src/routes/projects/analytics.tsx ──
      Grid of StatBlock-style metric cards. Funnel visualization styled
      with cream/teal/orange. (No chart library swap — use existing.)

      ── apps/web/src/routes/projects/settings.tsx ──
      Multi-section page. The Sending Domain section uses the
      .domain-header + .dns-table layout from mockup lines 1436–1470:
        - DomainHeader: project domain + Verified/Pending status pill
          + "Re-check DNS" primary button.
        - DnsTable: stack of DnsRow components (TXT/CNAME/TXT for
          DKIM/Return-Path/DMARC).
      Other sections (Email sender, Tone, Key actions, Frequency,
      Quiet hours, Knowledge base) styled as Card variant=paper with
      eyebrow + content. Keep existing forms.

      ── Tests ──
      No projects/* tests exist currently — do NOT introduce new tests
      in this task; defer to task 5.
    files:
      - apps/web/src/routes/projects/index.tsx
      - apps/web/src/routes/projects/queue.tsx
      - apps/web/src/routes/projects/replies.tsx
      - apps/web/src/routes/projects/reply-detail.tsx
      - apps/web/src/routes/projects/users.tsx
      - apps/web/src/routes/projects/analytics.tsx
      - apps/web/src/routes/projects/settings.tsx
      - apps/web/src/components/marketing/hero-art.tsx
    depends_on:
      - ui-primitives-and-shell
    verification: |
      - typecheck + lint pass.
      - Manual smoke: navigate every page; data renders, no runtime errors.
      - Hero stats render real values OR explicit em-dashes — no fake numbers.
    test_spec: |
      - No new tests in this task. Existing dashboard-layout test still passes.
    intake_ref: "mockup §queue, §reply-detail, §domain, §hero"
    constraints:
      - "Preserve all data flows — existing query hooks, form submits, and route loaders are UNCHANGED."
      - "Hero stats must come from real data; render '—' for missing values, never invent."
      - "Keep route URLs and component file names identical so router matchers don't break."

  - id: auth-misc-and-tests
    title: "Auth pages, unsubscribe, suite-wide test/lint pass"
    description: |
      Final task. Bring the remaining routes into the design language
      and run the full test/lint/typecheck suite to a clean state.

      ── apps/web/src/routes/auth/login.tsx ──
      Centered Card variant=cream rounded-card-lg bg-paper border-1.5
      charcoal. Eyebrow "↳ Sign in", h1 "Welcome <em>back</em>." (Fraunces
      48px), email + password Inputs styled with new tokens (1.5 border,
      cream-warm bg on focus), primary orange button "Sign in →",
      secondary ghost link "Continue with Google" (with Google G icon).
      Footer: small text + register link.

      ── apps/web/src/routes/auth/register.tsx ──
      Mirror of login: "Make a <em>new pot of coffee</em>." OR more
      neutral "Start your <em>workspace</em>." (pick the workspace
      version — keeps the warm voice without leaning into the
      mid-century-period extras).

      ── apps/web/src/routes/auth/google-callback.tsx ──
      Loading state: centered Card with spinning AtomMark + "Hooking
      you up. One moment." copy.

      ── apps/web/src/routes/unsubscribe.tsx ──
      Public-facing page (rendered for non-authenticated users). Same
      cream paper background, single-column Card variant=cream with
      mustard star ornament, h1 "You're <em>off the list</em>." +
      explanation paragraph + (if applicable) re-subscribe button.

      ── Test sweep ──
        1. Run `pnpm --filter @ai-revenue-manager/web check-types`.
           Fix every type error (most likely from Button variant rename
           or Badge → Pill alias mismatches).
        2. Run `pnpm --filter @ai-revenue-manager/web lint`. Fix.
        3. Run `pnpm --filter @ai-revenue-manager/web test`. The known
           changed tests are:
             - dashboard-layout.test.tsx (updated in task 2)
             - step-2-site-read.test.tsx (updated in task 3)
             - step-3-kb.test.tsx (updated in task 3)
             - step-7-api-key.test.tsx (updated in task 3)
             - lib/onboarding-client.test.ts (already modified pre-feature
               on main — leave as-is unless it breaks against new ui)
             - unsubscribe.test.tsx (likely needs copy update)
           Update `unsubscribe.test.tsx` to match new copy.
        4. Re-run all three commands; loop until green.

      ── Manual smoke ──
      Boot dev server (`just web` or `pnpm --filter web dev`), click
      through the entire app: auth → onboarding 1→8 → dashboard → queue
      (expand a row) → replies → reply detail → settings → analytics →
      users → unsubscribe. Confirm no runtime errors and no obvious
      visual regressions.
    files:
      - apps/web/src/routes/auth/login.tsx
      - apps/web/src/routes/auth/register.tsx
      - apps/web/src/routes/auth/google-callback.tsx
      - apps/web/src/routes/unsubscribe.tsx
      - apps/web/src/routes/unsubscribe.test.tsx
    depends_on:
      - ui-primitives-and-shell
    verification: |
      - `pnpm --filter @ai-revenue-manager/web check-types` exits 0.
      - `pnpm --filter @ai-revenue-manager/web lint` exits 0.
      - `pnpm --filter @ai-revenue-manager/web test` exits 0 (all
        existing tests pass; no new tests required).
      - Manual smoke confirms every founder route renders.
    test_spec: |
      - unsubscribe.test.tsx updated for new copy.
      - No new tests added beyond updating existing ones.
    intake_ref: "mockup §global-styles; CLAUDE.md auth"
    constraints:
      - "Do NOT modify auth controller logic, OAuth callback handlers, or unsubscribe API — visual only."
      - "If a test failure is unrelated to the redesign (pre-existing main breakage), call it out — don't paper over it."
```

## Lint and test commands

For Phase 4 hook gate and Phase 5 verify:

```yaml
lint_commands:
  - pnpm --filter @ai-revenue-manager/web lint
  - pnpm --filter @ai-revenue-manager/web check-types
test_commands:
  - pnpm --filter @ai-revenue-manager/web test
```

The pre-commit hook (lint-staged + husky) runs prettier + lint on
staged files automatically — Phase 4 will exercise it via a real
commit without `--no-verify`.

## Risks

- **Test brittleness from class-name assertions.** Most existing
  tests use Testing Library role/label queries which are robust;
  if any assert on Tailwind class names, swap to behavior-based
  assertions before the redesign breaks them.
- **shadcn primitives elsewhere in the tree.** The refactor renames
  Badge variants and Button variants. Search for every `<Button
  variant=...>` and `<Badge variant=...>` callsite; fix or alias.
- **Font flash (FOIT).** Fraunces is variable; rendering a 78px hero
  before the font loads will jolt. Use `font-display: swap` (set in
  the Google Fonts URL with `&display=swap`, already present) and
  accept the swap.
- **Mockup vs accessibility.** Verify color contrast on
  charcoal/cream and orange/cream pairings — mockup palette is high-
  contrast for body text; double-check the rust-on-cream pill which
  is borderline. Adjust orange-deep if AA fails.

## Out of scope (for clarity)

- services/api or packages/shared changes
- new routes
- changes to TanStack Router setup
- new dependencies beyond Google Fonts (no animation library, no
  SVG library — handcrafted SVGs only, per mockup)
- marketing/landing site
