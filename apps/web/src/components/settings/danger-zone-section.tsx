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
        /* name stays empty; confirm won't enable until a refetch */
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
        <p className="text-[13px] text-charcoal-soft">Deleting is immediate and irreversible.</p>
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
            This permanently deletes the project and all of its data. To confirm, type the project
            name below.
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
              aria-label="Confirm delete project"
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
