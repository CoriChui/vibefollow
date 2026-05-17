# Vibefollow documentation site

Public, anonymous-access docs at [docs.vibefollow.com](https://docs.vibefollow.com). Built with [Mintlify](https://mintlify.com).

This directory is **not** a pnpm workspace member. It carries its own `package.json` purely so the Mintlify CLI is locally installable; nothing here is published or part of the Turbo pipeline.

## Local preview

```bash
cd docs-site
npm install            # installs the mint CLI locally
npx mint dev           # opens http://localhost:3000 with live reload
```

Or install the CLI globally (recommended for frequent editing):

```bash
npm install -g mint
mint dev               # from inside docs-site/
```

The dev server watches every `.mdx` file under `docs-site/`. Saving a file triggers an instant reload.

## Quality checks

```bash
npx mint broken-links  # crawls the site, fails on any internal 404
```

The CI job `docs-build-check` in `.gitlab-ci.yml` runs the same checks on every MR that touches `docs-site/`.

## Authoring conventions

- Every page is `.mdx` with frontmatter (`title`, `description`).
- Use the brand name **Vibefollow** in prose; the class identifier `VibeFollow` only appears in code blocks.
- Code samples never inline a real-looking API key — always `process.env.VIBEFOLLOW_API_KEY!`.
- Reusable snippets live in `snippets/` and are imported via `<Snippet file="…" />` (or MDX `import`).

## Deployment

Mintlify deploys automatically on every push to `main` that touches `docs-site/`. The GitLab integration is installed at the Mintlify-account level (Mintlify dashboard → Integrations → GitLab). No CI deploy step lives in this repo — `docs-build-check` is purely a quality gate.

## Editing pages

| Page | Source map |
| --- | --- |
| `introduction.mdx` | Landing — what Vibefollow is + three navigation cards |
| `quickstart.mdx` | Mirrors `packages/sdk/README.md` quickstart |
| `authentication.mdx` | API-key lifecycle + dashboard screenshot |
| `events/*` | Lifecycle event catalog + generic tracking |
| `webhooks/*` | Signature verification + event-type payloads |
| `sdk/*` | Class + resource + error reference, sourced from `packages/sdk/src/` |
| `api-reference/*` | REST shape + per-resource endpoint docs |
| `errors.mdx` | Global error envelope reference |
| `changelog.mdx` | Mirrored from `packages/sdk/CHANGELOG.md` |

The full sourcing matrix lives in `docs/vibefollow-docs-site-implementation.md` §4.

## Adding a page

1. Create `path/to/page.mdx` with frontmatter.
2. Add its path (no `.mdx` extension) to the correct `groups.pages` array in `docs.json`.
3. `npx mint dev` to verify locally.
4. Commit; Mintlify auto-deploys on merge to `main`.

## Brand assets

- `logo/light.svg` — wordmark in charcoal for light mode (24×140 nominal)
- `logo/dark.svg` — wordmark in cream for dark mode
- `favicon.svg` — 32×32 Vibefollow mark
- Replace these with the marketing-site source files when finalised.
