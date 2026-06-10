# Delete Project (Settings Danger Zone)

**Date:** 2026-06-08
**Status:** Design — pending written review
**Branch:** `feat/delete-project`

## Problem

There is no way for a founder to delete a project. The only cleanup path is direct DB manipulation. Founders need a self-serve "Delete project" action in Settings — for abandoned test projects, offboarding, or starting over.

## Decision: hard delete

Deleting a project is a **hard, irreversible cascade delete** (chosen over soft delete). The `Project` row's `onDelete: Cascade` foreign keys already tear down every child: tracked users, events, drafts, settings, domain, trigger rules, knowledge base, metering, and hallucination/audit logs. No `deletedAt` column, no list-filtering, no recovery. This fits an internal/MVP tool where "deleted" means gone. (Billing is manual in MVP and Stripe is not yet wired, so the loss of metering rows on delete is acceptable; revisit if/when automated billing lands.)

## Non-goals

- No soft delete / recovery / trash.
- No external Postmark domain teardown — we delete the local `domains` row via cascade; the externally-verified sending domain in Postmark is left as-is (a future cleanup job can reclaim it). Documented, not built.
- No "transfer project to another founder" or export-before-delete.
- No bulk delete.

## Design

### 1. Backend — `DELETE /api/projects/:id`

`ProjectsService.delete(founderId, projectId)`:
- Reuse the existing `getOwned(founderId, projectId)` (throws `NotFoundException` `project_not_found` when the founder doesn't own it — so a non-owner can't delete and can't probe existence).
- `await this.prisma.project.delete({ where: { id: projectId } })` — DB cascade handles all children.
- Log `{ projectId, founderId }` `'project deleted'`.
- Return the deleted id: `{ id: projectId }`.

`ProjectsController` — add to the existing `@Controller('projects')`:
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
(`Delete` added to the `@nestjs/common` import.)

### 2. Web client — `deleteProject`

In `apps/web/src/lib/auth-client.ts`, next to `createProject`:
```ts
export async function deleteProject(projectId: string): Promise<{ id: string }> {
  return request<{ id: string }>(`/projects/${projectId}`, { method: 'DELETE' });
}
```

### 3. Settings UI — Danger Zone

A new `DangerZoneSection({ projectId, projectName })` component (`apps/web/src/components/settings/danger-zone-section.tsx`), rendered at the **bottom of the Sending tab** in `settings.tsx` (the default landing tab; there is no dedicated "General" tab). It uses the canonical `SettingsSection` with a destructive accent:
- `eyebrow="Danger zone"`, `title="Delete this project"`, `description` warning that deletion is permanent and removes all users, drafts, events, settings, and history.
- A single `<Button variant="outline" size="sm">` labeled **"Delete project"** with rust text (`text-rust`), opening a confirmation `Dialog` (the existing `ui/dialog` primitive).
- **Type-to-confirm:** the dialog shows "Type **{projectName}** to confirm" with an `<Input>`; the destructive confirm button (`variant="primary"`-equivalent rust, or `variant="outline"` with rust text — match the cluster-card destructive styling) is `disabled` until the typed value `=== projectName` (exact match). This guards against accidental deletion.
- On confirm → calls `deleteProject(projectId)`; shows a busy state; on error surfaces the message inline.

`projectName` is sourced by the parent (settings.tsx already can fetch the project; if not readily available, `DangerZoneSection` fetches `getProjects()` and finds by `projectId`). Keep it self-contained: the component fetches the project name on mount if not passed.

### 4. Post-delete navigation

After `deleteProject` resolves, in the component's confirm handler:
1. Fetch `getProjects()` (now excludes the deleted one).
2. If `remaining.length > 0`: `localStorage.setItem('arm.activeProjectId', remaining[0].id)`.
   Else: `localStorage.removeItem('arm.activeProjectId')`.
3. `navigate('/projects', { replace: true })` (React Router) — the existing project switcher/list, which handles pick-or-create.

This also covers the dangling-active-project case: the dashboard layout already redirects to `/projects` when the stored `arm.activeProjectId` isn't found in the fetched list (`dashboard-layout.tsx:113-118`), so even an in-flight stale tab recovers; the explicit navigation just makes it immediate from the Settings page.

## Architecture / data flow

```
Settings (Sending tab)
  └─ DangerZoneSection(projectId, projectName)
       └─ [Delete project] → Dialog (type-to-confirm)
            └─ deleteProject(projectId)  ── DELETE /api/projects/:id ──▶ ProjectsService.delete
                                                                          └─ getOwned (404 if not owner)
                                                                          └─ prisma.project.delete  (DB cascade → all children)
            └─ getProjects() → repoint/clear arm.activeProjectId → navigate('/projects')
```

## Error handling

- Non-owner / missing project → 404 `project_not_found` (from `getOwned`); the client surfaces the message inline in the dialog.
- Network/server error → caught in the confirm handler, inline error, dialog stays open, `arm.activeProjectId` untouched, no navigation.
- Confirm button disabled until exact name match → no accidental deletes.

## Testing

**Backend** (`projects.service.spec.ts`, `projects.controller` e2e/int as the module already has):
- `delete` calls `prisma.project.delete` for an owned project and returns `{ id }`.
- non-owner → `getOwned` throws `project_not_found`; `prisma.project.delete` never called.

**Web** (`danger-zone-section.test.tsx`):
- renders the "Delete project" button and the danger-zone header.
- clicking opens the dialog; the confirm button is **disabled** until the typed text exactly equals the project name; mismatched text keeps it disabled.
- confirming calls `deleteProject(projectId)`, then sets/removes `arm.activeProjectId` and calls `navigate('/projects')` (assert both branches: another project remaining → repoint; last project → clear).
- a rejected `deleteProject` shows the error inline and does NOT navigate or clear `arm.activeProjectId`.

## Files

- Modify: `services/api/src/modules/projects/projects.service.ts` — add `delete`.
- Modify: `services/api/src/modules/projects/projects.controller.ts` — add `@Delete(':id')`.
- Modify: `services/api/src/modules/projects/projects.service.spec.ts` — delete tests.
- Create: `apps/web/src/components/settings/danger-zone-section.tsx`.
- Create: `apps/web/src/components/settings/danger-zone-section.test.tsx`.
- Modify: `apps/web/src/lib/auth-client.ts` — add `deleteProject`.
- Modify: `apps/web/src/routes/projects/settings.tsx` — render `DangerZoneSection` at the bottom of the Sending tab.

## Risks / tradeoffs

- **Irreversible.** Mitigated by type-to-confirm-by-name. No recovery by design.
- **Orphaned Postmark domain.** External sending domain remains verified in Postmark after local delete; out of scope (future reclamation job).
- **Metering loss.** Hard delete removes the project's metering rows; acceptable while billing is manual. Revisit before automated billing.
