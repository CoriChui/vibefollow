# Delete Project Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let a founder permanently delete a project from the Settings page — a hard cascade delete behind a type-the-name confirmation, with the UI repointing to a remaining project (or the switcher) afterward.

**Architecture:** New `DELETE /api/projects/:id` (service reuses the existing `getOwned` ownership check, then `prisma.project.delete` — DB `onDelete: Cascade` FKs tear down all children). New `deleteProject` web client. A self-contained `DangerZoneSection` React component (canonical `SettingsSection` + confirm `Dialog`, type-to-confirm by name) rendered at the bottom of the Settings "Sending" tab; on success it repoints/clears `localStorage.arm.activeProjectId` and navigates to `/projects`.

**Tech Stack:** NestJS 11 + Prisma 6 (Jest, TZ=UTC). Vite + React 19 + React Router + TanStack Query (Vitest + Testing Library).

**Branch:** `feat/delete-project` (already created off `main`).

**Spec:** `docs/superpowers/specs/2026-06-08-delete-project-design.md`.

---

## Context (read first)

- `services/api/src/modules/projects/projects.service.ts` — `getOwned(founderId, projectId)` (line ~121) does `prisma.project.findFirst({ where: { id, founderId } })` and throws `NotFoundException({ code: 'project_not_found', message: 'Project not found' })` when missing. The service has a pino `logger` (used by `updateStatus`). `prisma` is `PrismaService`.
- `services/api/src/modules/projects/projects.controller.ts` — `@Controller('projects')`, uses `@CurrentFounder()`, `ParseUUIDPipe`, `{ data }` envelope. Imports from `@nestjs/common` (add `Delete`).
- `services/api/src/modules/projects/projects.service.spec.ts` — `prisma.project` is a jest-mock object (`create/findMany/count/findFirst/update`) provided via `{ provide: PrismaService, useValue: prisma }`. Add `delete: jest.fn()` to it.
- `apps/web/src/lib/auth-client.ts` — `request<T>(path, options)` helper (line 47) wraps fetch + envelope unwrap; `createProject` (line ~210) and `getProjects` (line ~191); `export interface Project` (line 163). `apps/web/src/lib/auth-client.test.ts` exists — match its mocking style.
- `apps/web/src/components/ui/dialog.tsx` — exports `Dialog`, `DialogContent`, `DialogHeader`, `DialogTitle`, `DialogFooter` (used by `cluster-card.tsx`). `Button` (`@/components/ui/button`, variants `outline`/`primary`/`ghost`, `size="sm"`), `Input` (`@/components/ui/input`), `Label` (`@/components/ui/label`).
- `apps/web/src/components/settings/settings-section.tsx` — `SettingsSection` (eyebrow/title/description/children, optional save footer). Import from `@/components/settings/settings-section`.
- `apps/web/src/routes/projects/settings.tsx` — the Sending tab is `{active === 'sending' && (<div className="space-y-6"> … </div>)}` starting line ~1248; sections are `SendingDomainSection`, `AssistantNameSection`, then several `SettingsSection`s (Auto-send, Frequency, Timing, Reply-to, Sender, Voice). `DangerZoneSection` goes as the LAST child of that div.
- `apps/web/src/components/dashboard-layout.tsx` — `const ACTIVE_PROJECT_KEY = 'arm.activeProjectId'`; on mount it redirects to `/projects` when the stored id isn't found in `getProjects()` (lines 104-118). React Router `useNavigate`.

**Conventions:** Conventional Commits, NO Co-Authored-By / AI attribution. No `any`, no floating promises. Web form elements use the `ui/` primitives (no native `<input>`).

---

## Task 1: Backend — `DELETE /api/projects/:id`

**Files:**
- Modify: `services/api/src/modules/projects/projects.service.ts`
- Modify: `services/api/src/modules/projects/projects.controller.ts`
- Test: `services/api/src/modules/projects/projects.service.spec.ts`

- [ ] **Step 1: Add `delete` to the test's prisma mock + write failing tests.** In `projects.service.spec.ts`, add `delete: jest.fn()` to the `prisma.project` mock object (both the TS type at ~line 22-28 and the `beforeEach` literal at ~line 46-52). Then add:

```ts
describe('delete', () => {
  it('deletes an owned project and returns its id', async () => {
    prisma.project.findFirst.mockResolvedValue({ id: 'proj-1', founderId: 'f1', name: 'X' });
    prisma.project.delete.mockResolvedValue({ id: 'proj-1' });

    const result = await service.delete('f1', 'proj-1');

    expect(prisma.project.delete).toHaveBeenCalledWith({ where: { id: 'proj-1' } });
    expect(result).toEqual({ id: 'proj-1' });
  });

  it('throws project_not_found and does not delete when the founder does not own it', async () => {
    prisma.project.findFirst.mockResolvedValue(null);

    await expect(service.delete('f1', 'proj-x')).rejects.toMatchObject({
      response: { code: 'project_not_found' },
    });
    expect(prisma.project.delete).not.toHaveBeenCalled();
  });
});
```

- [ ] **Step 2: Run to confirm failure.**
Run: `cd services/api && pnpm exec jest src/modules/projects/projects.service.spec.ts -t delete`
Expected: FAIL — `service.delete is not a function`.

- [ ] **Step 3: Implement `delete` in `ProjectsService`.** Add (after `updateStatus`):

```ts
  /**
   * Permanently delete a project the founder owns. The Project row's
   * onDelete: Cascade foreign keys remove every child (tracked users,
   * events, drafts, settings, domain, trigger rules, knowledge base,
   * metering, audit logs). Irreversible.
   */
  async delete(founderId: string, projectId: string): Promise<{ id: string }> {
    await this.getOwned(founderId, projectId); // throws project_not_found if not owned
    await this.prisma.project.delete({ where: { id: projectId } });
    this.logger.log({ projectId, founderId }, 'project deleted');
    return { id: projectId };
  }
```

- [ ] **Step 4: Run to confirm pass.**
Run: `cd services/api && pnpm exec jest src/modules/projects/projects.service.spec.ts -t delete`
Expected: PASS (2 tests).

- [ ] **Step 5: Add the controller route.** In `projects.controller.ts`, add `Delete` to the `@nestjs/common` import, and add to `ProjectsController`:

```ts
  @Delete(':id')
  @HttpCode(200)
  async remove(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return { data: await this.projectsService.delete(founder.id, id) };
  }
```

- [ ] **Step 6: Typecheck + commit.**
Run: `pnpm turbo check-types --filter=@ai-revenue-manager/api` → clean.
```bash
git add services/api/src/modules/projects/projects.service.ts services/api/src/modules/projects/projects.controller.ts services/api/src/modules/projects/projects.service.spec.ts
git commit -m "feat(api): DELETE /projects/:id — hard cascade delete of an owned project"
```

---

## Task 2: Web client — `deleteProject`

**Files:**
- Modify: `apps/web/src/lib/auth-client.ts`
- Test: `apps/web/src/lib/auth-client.test.ts`

- [ ] **Step 1: Write the failing test.** In `auth-client.test.ts` (match the file's existing fetch-mock + localStorage style), add:

```ts
it('deleteProject DELETEs /projects/:id and returns the id', async () => {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ data: { id: 'proj-1' } }),
  } as unknown as Response);
  vi.stubGlobal('fetch', fetchMock);

  const { deleteProject } = await import('./auth-client');
  const res = await deleteProject('proj-1');

  const [url, init] = fetchMock.mock.calls[0];
  expect(String(url)).toContain('/projects/proj-1');
  expect(init.method).toBe('DELETE');
  expect(res).toEqual({ id: 'proj-1' });
});
```
(If `auth-client.test.ts` uses a shared `request`/fetch harness rather than `vi.stubGlobal`, mirror that instead. The assertion essentials: DELETE verb, `/projects/proj-1` path, returns `{ id }`.)

- [ ] **Step 2: Run to confirm failure.**
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/lib/auth-client.test.ts -t deleteProject`
Expected: FAIL — `deleteProject` is not exported.

- [ ] **Step 3: Implement.** In `auth-client.ts`, after `createProject`:

```ts
/**
 * DELETE /api/projects/:id — permanently delete a project and (server-side
 * cascade) all of its data. Irreversible.
 */
export async function deleteProject(projectId: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/projects/${projectId}`, { method: 'DELETE' });
}
```

- [ ] **Step 4: Run to confirm pass.**
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/lib/auth-client.test.ts -t deleteProject`
Expected: PASS.

- [ ] **Step 5: Commit.**
```bash
git add apps/web/src/lib/auth-client.ts apps/web/src/lib/auth-client.test.ts
git commit -m "feat(web): deleteProject client for DELETE /projects/:id"
```

---

## Task 3: `DangerZoneSection` component

**Files:**
- Create: `apps/web/src/components/settings/danger-zone-section.tsx`
- Test: `apps/web/src/components/settings/danger-zone-section.test.tsx`

- [ ] **Step 1: Write the failing test.** `danger-zone-section.test.tsx` — mock `@/lib/auth-client` and `useNavigate`; provide a localStorage mock matching the repo's other web tests (e.g. the shim used in `analytics.test.tsx`). Assert the four behaviors:

```tsx
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigate = vi.fn();
vi.mock('react-router', async (orig) => ({ ...(await orig()), useNavigate: () => navigate }));
vi.mock('@/lib/auth-client', () => ({
  getProjects: vi.fn(),
  deleteProject: vi.fn(),
}));
import { getProjects, deleteProject } from '@/lib/auth-client';
import { DangerZoneSection } from './danger-zone-section';

const ACTIVE_KEY = 'arm.activeProjectId';

describe('DangerZoneSection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    localStorage.setItem(ACTIVE_KEY, 'proj-1');
    (getProjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'proj-1', name: 'Acme' }]);
  });
  afterEach(() => vi.restoreAllMocks());

  it('confirm button stays disabled until the typed name matches exactly', async () => {
    render(<DangerZoneSection projectId="proj-1" projectName="Acme" />);
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    const confirm = await screen.findByRole('button', { name: /^delete (this )?project$/i });
    // find the confirm button inside the dialog (the destructive one)
    const input = screen.getByLabelText(/type .*to confirm/i);
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'Acm' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(input, { target: { value: 'Acme' } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
  });

  it('on confirm: deletes, repoints arm.activeProjectId to a remaining project, navigates to /projects', async () => {
    (deleteProject as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'proj-1' });
    (getProjects as ReturnType<typeof vi.fn>).mockResolvedValue([{ id: 'proj-2', name: 'Other' }]);
    render(<DangerZoneSection projectId="proj-1" projectName="Acme" />);
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    fireEvent.change(await screen.findByLabelText(/type .*to confirm/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /^delete (this )?project$/i }));
    await waitFor(() => expect(deleteProject).toHaveBeenCalledWith('proj-1'));
    await waitFor(() => expect(localStorage.getItem(ACTIVE_KEY)).toBe('proj-2'));
    expect(navigate).toHaveBeenCalledWith('/projects', { replace: true });
  });

  it('on confirm with no projects remaining: clears arm.activeProjectId', async () => {
    (deleteProject as ReturnType<typeof vi.fn>).mockResolvedValue({ id: 'proj-1' });
    (getProjects as ReturnType<typeof vi.fn>).mockResolvedValue([]);
    render(<DangerZoneSection projectId="proj-1" projectName="Acme" />);
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    fireEvent.change(await screen.findByLabelText(/type .*to confirm/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /^delete (this )?project$/i }));
    await waitFor(() => expect(localStorage.getItem(ACTIVE_KEY)).toBeNull());
    expect(navigate).toHaveBeenCalledWith('/projects', { replace: true });
  });

  it('surfaces an error and does not navigate or clear the active id when delete fails', async () => {
    (deleteProject as ReturnType<typeof vi.fn>).mockRejectedValue(new Error('boom'));
    render(<DangerZoneSection projectId="proj-1" projectName="Acme" />);
    fireEvent.click(screen.getByRole('button', { name: /delete project/i }));
    fireEvent.change(await screen.findByLabelText(/type .*to confirm/i), { target: { value: 'Acme' } });
    fireEvent.click(screen.getByRole('button', { name: /^delete (this )?project$/i }));
    await waitFor(() => expect(screen.getByText(/boom/)).toBeTruthy());
    expect(navigate).not.toHaveBeenCalled();
    expect(localStorage.getItem(ACTIVE_KEY)).toBe('proj-1');
  });
});
```
(Adjust the exact role/name/label queries to the rendered markup — the essentials: type-to-confirm gating, `deleteProject` called, both navigation branches, error path. If `react-router` is imported elsewhere as `react-router-dom`, mock that module name instead — match settings.tsx's import.)

- [ ] **Step 2: Run to confirm failure.**
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/settings/danger-zone-section.test.tsx`
Expected: FAIL — module not found.

- [ ] **Step 3: Implement the component.** `danger-zone-section.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { getProjects, deleteProject } from '@/lib/auth-client';
import { SettingsSection } from '@/components/settings/settings-section';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';

/**
 * Danger zone — permanently delete this project. Hard cascade delete on the
 * server; guarded by a type-the-exact-name confirmation. On success, repoints
 * the active-project pointer to a remaining project (or clears it) and routes
 * to the project switcher.
 */
export function DangerZoneSection({
  projectId,
  projectName: projectNameProp,
}: {
  projectId: string;
  projectName?: string;
}) {
  const navigate = useNavigate();
  const [projectName, setProjectName] = useState<string>(projectNameProp ?? '');
  const [open, setOpen] = useState(false);
  const [confirmText, setConfirmText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Self-fetch the name for the confirmation prompt when not supplied.
  useEffect(() => {
    if (projectNameProp) return;
    let cancelled = false;
    getProjects()
      .then((projects) => {
        if (cancelled) return;
        const match = projects.find((p) => p.id === projectId);
        if (match) setProjectName(match.name);
      })
      .catch(() => {
        /* name stays empty; confirm simply won't enable until refetch */
      });
    return () => {
      cancelled = true;
    };
  }, [projectId, projectNameProp]);

  const confirmEnabled = projectName.length > 0 && confirmText.trim() === projectName;

  async function handleDelete() {
    setBusy(true);
    setError(null);
    try {
      await deleteProject(projectId);
      const remaining = await getProjects();
      if (remaining.length > 0) {
        localStorage.setItem(ACTIVE_PROJECT_KEY, remaining[0].id);
      } else {
        localStorage.removeItem(ACTIVE_PROJECT_KEY);
      }
      void navigate('/projects', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the project.');
      setBusy(false);
    }
  }

  return (
    <SettingsSection
      eyebrow="Danger zone"
      title="Delete this project"
      description="Permanently delete this project and everything in it — tracked users, drafts, events, settings, sending domain, and history. This cannot be undone."
    >
      <div className="flex items-center justify-between gap-4 rounded-card border border-rust/30 bg-rust/5 px-4 py-3">
        <p className="text-[13px] text-charcoal-soft">
          Deleting is immediate and irreversible.
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="text-rust border-rust/40 hover:bg-rust/10 shrink-0"
          onClick={() => {
            setConfirmText('');
            setError(null);
            setOpen(true);
          }}
        >
          Delete project
        </Button>
      </div>

      <Dialog open={open} onOpenChange={(v) => !busy && setOpen(v)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete {projectName || 'this project'}?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-charcoal-soft">
            This permanently deletes the project and all of its data. To confirm, type the
            project name below.
          </p>
          <div className="flex flex-col gap-2">
            <Label htmlFor="confirm-project-name">
              Type <strong>{projectName}</strong> to confirm
            </Label>
            <Input
              id="confirm-project-name"
              value={confirmText}
              onChange={(e) => setConfirmText(e.target.value)}
              placeholder={projectName}
              autoComplete="off"
            />
          </div>
          {error && (
            <p className="text-[13px] text-rust" role="alert">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setOpen(false)} disabled={busy}>
              Cancel
            </Button>
            <Button
              className="bg-rust text-cream hover:bg-rust/90"
              disabled={!confirmEnabled || busy}
              onClick={() => void handleDelete()}
            >
              {busy ? 'Deleting…' : 'Delete project'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsSection>
  );
}
```
Notes for the implementer:
- Confirm whether the repo imports the router from `react-router` or `react-router-dom` (grep `settings.tsx` / `dashboard-layout.tsx`) and use the SAME module specifier in both the component import and the test mock.
- The two confirm buttons (the danger-zone trigger and the dialog confirm) share the label "Delete project". If that makes the test's role-query ambiguous, give the dialog confirm an `aria-label` (e.g. `aria-label="Confirm delete project"`) and query that — keep the visible text "Delete project".
- `rounded-card`, `text-rust`, `bg-rust`, `text-cream` are existing Tailwind tokens in this app; verify the exact rust token names against another component (e.g. `cluster-card.tsx` uses `text-rust`).

- [ ] **Step 4: Run to confirm pass.**
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run src/components/settings/danger-zone-section.test.tsx`
Expected: PASS (4 tests).

- [ ] **Step 5: Typecheck + commit.**
Run: `pnpm turbo check-types --filter=@ai-revenue-manager/web` → clean.
```bash
git add apps/web/src/components/settings/danger-zone-section.tsx apps/web/src/components/settings/danger-zone-section.test.tsx
git commit -m "feat(web): DangerZoneSection — delete project with type-to-confirm"
```

---

## Task 4: Wire into Settings + full verification

**Files:**
- Modify: `apps/web/src/routes/projects/settings.tsx`

- [ ] **Step 1: Import + render.** In `settings.tsx`, add the import near the other settings-component imports (~line 47):
```ts
import { DangerZoneSection } from '@/components/settings/danger-zone-section';
```
Then render it as the LAST child of the Sending-tab container — inside `{active === 'sending' && (<div className="space-y-6"> … </div>)}`, immediately before that `<div>` closes (after the Voice & tone `SettingsSection`):
```tsx
                  {projectId && <DangerZoneSection projectId={projectId} />}
```

- [ ] **Step 2: Verify the full web suite + build.**
Run: `pnpm --filter @ai-revenue-manager/web exec vitest run` → all green (existing settings tests unaffected — DangerZoneSection self-fetches and renders an extra section; if a settings.tsx test asserts an exact section count, update it).
Run: `pnpm turbo check-types --filter=@ai-revenue-manager/web` → clean.
Run: `pnpm turbo build --filter=@ai-revenue-manager/web` → clean.

- [ ] **Step 3: Commit.**
```bash
git add apps/web/src/routes/projects/settings.tsx
git commit -m "feat(web): surface DangerZoneSection at the bottom of the Sending tab"
```

---

## Task 5: Verification + final review

- [ ] **Step 1: Gates.**
Run:
```
cd services/api && pnpm exec jest src/modules/projects
pnpm turbo check-types lint --filter=@ai-revenue-manager/api --filter=@ai-revenue-manager/web
pnpm --filter @ai-revenue-manager/web exec vitest run
pnpm turbo build --filter=@ai-revenue-manager/web
```
All green.

- [ ] **Step 2: Final review.** Dispatch a reviewer over `git diff main...feat/delete-project` asserting: ownership enforced (non-owner → 404, no delete); the delete is a pure `prisma.project.delete` relying on DB cascade (no manual child deletes, no `any`, no floating promises); the confirm button cannot fire without an exact name match; both post-delete navigation branches (repoint vs clear) + the error path (no navigation, active id untouched) behave per spec; the danger zone is the only Settings change and existing settings sections/tests are unaffected; envelope + error-code conventions match.

- [ ] **Step 3 (optional manual):** With the dev stack running, open Settings → Sending → Danger zone on a throwaway project, type the name, confirm, and verify it deletes, repoints to another project (or the switcher), and that re-opening shows it gone.

---

## Self-Review Notes

- **Spec coverage:** hard cascade delete → Task 1 (service `delete` + DB cascade); `DELETE /api/projects/:id` + ownership 404 → Task 1; `deleteProject` client → Task 2; DangerZoneSection / type-to-confirm / SettingsSection / rust accent → Task 3; post-delete repoint-or-clear `arm.activeProjectId` + `navigate('/projects')` + error path → Task 3; bottom-of-Sending placement → Task 4. Non-goals (soft delete, Postmark teardown) — no task touches them.
- **Type consistency:** `delete(founderId, projectId): { id }` identical in service (Task 1), controller wiring, and `deleteProject(projectId): { id }` client (Task 2). `DangerZoneSection({ projectId, projectName? })` prop shape matches its render in settings.tsx (`projectId` only — name self-fetched) and the test. `ACTIVE_PROJECT_KEY = 'arm.activeProjectId'` matches `dashboard-layout.tsx`.
- **Placeholder scan:** all code steps contain real code; the only judgment notes (router module specifier, rust token names, dialog confirm `aria-label` for query disambiguation) are explicit verify-against-existing-code instructions, not content gaps.
