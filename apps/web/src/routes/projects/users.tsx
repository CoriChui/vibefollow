// Users route — mid-century redesign. Data hooks, filters, and columns unchanged.
import { useEffect, useState } from 'react';
import { DateTime } from 'luxon';
import { Link } from 'react-router';
import { Upload as UploadIcon } from 'lucide-react';
import { useChatContext } from '@/lib/chat-context';
import { listTrackedUsers, type TrackedUser } from '@/lib/users-client';
import { readCache, writeCache } from '@/lib/route-cache';
import type { LifecycleStage } from '@ai-revenue-manager/shared';
import { Pill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Eyebrow } from '@/components/ui/eyebrow';
import { EmptyCard } from '@/components/ui/empty-card';
import { AudienceChip } from '@/components/audience-chip';
import { UserProfileDrawer } from '@/components/user-profile-drawer';
import { listAudiences, saveAudience, type Audience } from '@/lib/api/audiences';
import { Skeleton } from '@/components/ui/skeleton';
import { DataCard } from '@/components/mobile/data-card';
import { useIsBelow } from '@/lib/viewport';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetBody,
  SheetFooter,
  SheetClose,
} from '@/components/ui/sheet';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const PAGE_SIZE = 20;

const ALL_STAGES: LifecycleStage[] = [
  'signed_up',
  'onboarding',
  'trial',
  'activated',
  'converted',
  'past_due',
  'at_risk',
  'cancelled',
  'churned',
  'unsubscribed',
];

function stagePillVariant(stage: LifecycleStage): 'pending' | 'approved' | 'sent' | 'skipped' {
  switch (stage) {
    case 'signed_up':
    case 'onboarding':
    case 'trial':
      return 'pending';
    case 'activated':
    case 'converted':
      return 'approved';
    case 'past_due':
    case 'at_risk':
    case 'cancelled':
    case 'churned':
      return 'sent';
    case 'unsubscribed':
      return 'skipped';
  }
}

function stageLabel(stage: LifecycleStage): string {
  return stage.replace(/_/g, ' ');
}

/**
 * Format an audience's last-recount time relative to now. Used by the
 * audience DataCard's Meta slot on the mobile card list. Mirrors the
 * heuristic already in `AudienceChip` (which has its own copy so the
 * desktop chip strip stays untouched).
 */
function formatRecountedAt(cachedAt: string | null | undefined): string {
  if (!cachedAt) return 'never recounted';
  const dt = DateTime.fromISO(cachedAt, { zone: 'utc' });
  const diffMin = Math.round(DateTime.utc().diff(dt, 'minutes').minutes);
  if (diffMin < 1) return 'recounted just now';
  if (diffMin < 60) return `recounted ${diffMin}m ago`;
  const diffH = Math.round(diffMin / 60);
  if (diffH < 24) return `recounted ${diffH}h ago`;
  return `recounted ${Math.round(diffH / 24)}d ago`;
}

// ─── Create-audience wizard ───────────────────────────────────────────────────
// Minimum-viable creation flow surfaced from the mobile audiences list. Lets a
// founder save a one-predicate audience (lifecycle-stage filter or "All users")
// without having to drop into chat. Renders as a full-screen bottom Sheet at
// <md per the M3 mobile plan; the desktop chip strip's existing chat-driven
// flow is preserved by leaving the `md:` callsites of this wizard hidden.

interface CreateAudienceSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  onCreated: (audience: Audience) => void;
}

function CreateAudienceSheet({
  open,
  onOpenChange,
  projectId,
  onCreated,
}: CreateAudienceSheetProps) {
  const [name, setName] = useState('');
  const [stage, setStage] = useState<LifecycleStage | '__any__'>('__any__');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Reset form whenever the sheet is opened so a previous attempt's state
  // doesn't bleed into a fresh creation.
  useEffect(() => {
    if (!open) return;
    setName('');
    setStage('__any__');
    setError(null);
    setSaving(false);
  }, [open]);

  async function handleSave() {
    if (!name.trim()) {
      setError('Audience name is required.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const predicateJson: Record<string, unknown> =
        stage === '__any__' ? {} : { lifecycleStage: stage };
      const created = await saveAudience(projectId, {
        name: name.trim(),
        predicateJson,
      });
      onCreated(created);
      onOpenChange(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create audience');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        snapPoints={[1]}
        className="md:max-w-[480px] md:mx-auto"
        aria-label="Create audience"
      >
        <SheetHeader>
          <SheetTitle>Create audience</SheetTitle>
          <SheetClose asChild>
            <button
              type="button"
              className="font-mono text-[12px] text-charcoal-soft hover:text-charcoal"
              aria-label="Close create audience"
            >
              ✕
            </button>
          </SheetClose>
        </SheetHeader>
        <SheetBody className="px-5 py-5 space-y-5">
          <div className="space-y-1.5">
            <label
              htmlFor="audience-name"
              className="block text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
            >
              Audience name
            </label>
            <Input
              id="audience-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. At-risk trial users"
              className="h-11"
              autoCapitalize="words"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
          <div className="space-y-1.5">
            <label
              htmlFor="audience-stage"
              className="block text-[11px] font-mono uppercase tracking-[0.1em] text-charcoal-soft"
            >
              Lifecycle filter
            </label>
            <Select value={stage} onValueChange={(v) => setStage(v as LifecycleStage | '__any__')}>
              <SelectTrigger id="audience-stage" className="h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__any__">All tracked users (no filter)</SelectItem>
                {ALL_STAGES.map((s) => (
                  <SelectItem key={s} value={s}>
                    {stageLabel(s)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-[11px] text-charcoal-soft">
              Vibefollow saves the predicate and starts counting matching users immediately. You can
              refine the filter from chat later.
            </p>
          </div>
          {error && (
            <p className="text-[12px] text-rust" role="alert">
              {error}
            </p>
          )}
        </SheetBody>
        <SheetFooter className="border-t border-line">
          <Button
            type="button"
            variant="outline"
            size="touch"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="primary"
            size="touch"
            onClick={() => {
              void handleSave();
            }}
            disabled={saving || !name.trim()}
          >
            {saving ? 'Saving…' : 'Save audience'}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

// ─── Skeleton ─────────────────────────────────────────────────────────────────
// Matches the loaded table: 4-column grid (email/ID flex / 140px name /
// 130px stage / 100px created). Renders 6 placeholder rows.

function UsersTableSkeleton() {
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden"
      aria-busy="true"
      aria-label="Loading users"
    >
      {/* Header row — static labels render as real text (founder
          feedback 2026-05-25: only mask backend data, never column
          headings). Mirrors the loaded-state header at line 620. */}
      <div
        className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
        style={{ gridTemplateColumns: '1fr 140px 130px 100px' }}
      >
        <span>Email / ID</span>
        <span>Name</span>
        <span>Stage</span>
        <span>Created</span>
      </div>
      {Array.from({ length: 6 }).map((_, i) => (
        <div
          key={i}
          className="grid px-5 py-3.5 items-center border-b-[1.5px] border-line last:border-b-0"
          style={{ gridTemplateColumns: '1fr 140px 130px 100px' }}
        >
          <div className="min-w-0 space-y-1.5">
            <Skeleton className="h-[14px] w-3/5" />
            <Skeleton className="h-[11px] w-2/5" />
          </div>
          <Skeleton className="h-[14px] w-24" />
          <Skeleton className="h-[22px] w-24 rounded-pill" />
          <Skeleton className="h-[12px] w-20" />
        </div>
      ))}
    </div>
  );
}

interface UsersCache {
  data: TrackedUser[];
  total: number;
}

function usersCacheKey(
  projectId: string,
  stage: LifecycleStage | undefined,
  audience: string | undefined,
  offset: number,
): string {
  return `users.${projectId}.${stage ?? 'all'}.${audience ?? 'all'}.${offset}`;
}

function audiencesCacheKey(projectId: string): string {
  return `users.audiences.${projectId}`;
}

export function Users() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const isMobile = useIsBelow('md');
  const [offset, setOffset] = useState(0);
  const [stageFilter, setStageFilter] = useState<LifecycleStage | undefined>(undefined);
  const [audienceFilter, setAudienceFilter] = useState<string | undefined>(undefined);
  // SWR-style seed: rehydrate users + total + audiences from the cache
  // so back-navigation to this page paints the same rows instantly
  // while the fresh fetch runs in the background.
  const initialUsersCache = projectId
    ? (readCache<UsersCache>(usersCacheKey(projectId, stageFilter, audienceFilter, offset)) ?? null)
    : null;
  const initialAudiences = projectId
    ? (readCache<Audience[]>(audiencesCacheKey(projectId)) ?? [])
    : [];
  const [users, setUsers] = useState<TrackedUser[]>(initialUsersCache?.data ?? []);
  const [total, setTotal] = useState(initialUsersCache?.total ?? 0);
  const [audiences, setAudiences] = useState<Audience[]>(initialAudiences);
  const [loading, setLoading] = useState(initialUsersCache === null);
  const [error, setError] = useState<string | null>(null);
  // Selected user id for the profile drawer; null = drawer closed.
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  // Create-audience sheet open state; mobile-only entry point.
  const [createAudienceOpen, setCreateAudienceOpen] = useState(false);
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'queue', filter: { lifecycleStage: stageFilter } });
    return () => setChatContext({ kind: 'none' });
  }, [stageFilter, setChatContext]);

  // Load audiences for the chip strip
  useEffect(() => {
    if (!projectId) return;
    void listAudiences(projectId)
      .then((list) => {
        setAudiences(list);
        writeCache(audiencesCacheKey(projectId), list);
      })
      .catch(() => {
        // Audiences are additive; silently ignore load failures
      });
  }, [projectId]);

  async function fetchUsers(
    id: string,
    stage: LifecycleStage | undefined,
    audience: string | undefined,
    off: number,
  ) {
    try {
      const result = await listTrackedUsers(id, {
        lifecycleStage: stage,
        audienceId: audience,
        offset: off,
        limit: PAGE_SIZE,
      });
      setUsers(result.data);
      setTotal(result.meta.pagination.total);
      writeCache<UsersCache>(usersCacheKey(id, stage, audience, off), {
        data: result.data,
        total: result.meta.pagination.total,
      });
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load users');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!projectId) {
      setLoading(false);
      setError('No active project selected. Go to Projects and select one.');
      return;
    }
    // Re-seed from cache when filters/offset change. Cached value paints
    // instantly while the fresh fetch runs in the background; only show
    // the table skeleton when this exact key has never been loaded.
    const cached = readCache<UsersCache>(
      usersCacheKey(projectId, stageFilter, audienceFilter, offset),
    );
    if (cached !== null) {
      setUsers(cached.data);
      setTotal(cached.total);
      setLoading(false);
    } else {
      setLoading(true);
    }
    void fetchUsers(projectId, stageFilter, audienceFilter, offset);
  }, [projectId, stageFilter, audienceFilter, offset]);

  function handleStageToggle(stage: LifecycleStage) {
    setOffset(0);
    setStageFilter((prev) => (prev === stage ? undefined : stage));
  }

  function handleAudienceSelect(id: string) {
    setOffset(0);
    setAudienceFilter((prev) => (prev === id ? undefined : id));
  }

  function handleAudienceDeleted(id: string) {
    setAudiences((prev) => prev.filter((a) => a.id !== id));
    if (audienceFilter === id) {
      setAudienceFilter(undefined);
      setOffset(0);
    }
  }

  function handleAudienceCreated(audience: Audience) {
    setAudiences((prev) => [audience, ...prev]);
  }

  function handleLoadMore() {
    setOffset((prev) => prev + PAGE_SIZE);
  }

  const hasMore = offset + users.length < total;

  return (
    <div className="py-6 px-4 md:py-12 md:px-8 lg:px-12 space-y-6 md:space-y-8">
      {/* Custom header — like SectionHead but with the Import button on the
          heading baseline, not floating above it. The Import button is the
          permanent re-entry point for the CSV importer (the wizard's Step 6
          is the primary surface; this is how a founder returns later to
          refresh or extend their list). */}
      <div className="mb-8 md:mb-12">
        <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4 md:gap-8">
          <div className="min-w-0">
            <Eyebrow tone="teal" prefix="none" className="mb-3">
              Tracked users
            </Eyebrow>
            <h2 className="font-serif font-bold text-[32px] md:text-[44px] leading-[1.05] md:leading-none tracking-[-0.02em] font-fraunces-display-soft [&_em]:italic [&_em]:text-orange [&_em]:font-fraunces-display-soft">
              {total > 0 ? (
                <>
                  {total.toLocaleString()} users in the <em>pipeline</em>
                </>
              ) : (
                <>
                  No users <em>yet</em>
                </>
              )}
            </h2>
          </div>
          <div className="flex flex-col md:items-end gap-3 md:shrink-0">
            <Button asChild variant="outline" size="touch">
              <Link to="/projects/import" aria-label="Import users from CSV">
                <UploadIcon className="w-4 h-4 mr-1.5" strokeWidth={1.75} />
                Import users
              </Link>
            </Button>
            <p className="text-[14px] md:text-[15px] text-charcoal-soft md:max-w-[380px] md:text-right">
              All users tracked in this project, filterable by lifecycle stage.
            </p>
          </div>
        </div>
      </div>

      {/* Audience strip — chips at md+, card list at <md.
          At <md we surface a "Create audience" entry point (full-screen
          bottom sheet wizard) above the list; the desktop chat-driven
          creation path stays untouched. */}
      {projectId && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-3">
            <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
              Saved audiences
            </p>
            {isMobile && (
              <Button
                type="button"
                variant="outline"
                size="touch"
                onClick={() => setCreateAudienceOpen(true)}
                aria-label="Create audience"
              >
                + Create
              </Button>
            )}
          </div>
          {audiences.length === 0 ? (
            <p className="text-[12px] text-charcoal-soft italic">
              {isMobile
                ? 'Tap Create to save your first audience, or define one from chat.'
                : 'Save a segment from chat or via the predicate editor.'}
            </p>
          ) : isMobile ? (
            <ul className="space-y-2" aria-label="Saved audiences">
              {audiences.map((audience) => {
                const selected = audienceFilter === audience.id;
                const memberCount =
                  audience.cachedCount != null
                    ? `${audience.cachedCount.toLocaleString()} member${audience.cachedCount === 1 ? '' : 's'}`
                    : 'Awaiting first recount';
                return (
                  <li key={audience.id}>
                    <DataCard
                      onClick={() => handleAudienceSelect(audience.id)}
                      ariaLabel={`${selected ? 'Clear filter for' : 'Filter users by'} audience ${audience.name}`}
                      className={selected ? 'border-charcoal bg-cream-warm' : undefined}
                    >
                      <DataCard.Primary>{audience.name}</DataCard.Primary>
                      <DataCard.Secondary>{memberCount}</DataCard.Secondary>
                      <DataCard.Meta>{formatRecountedAt(audience.cachedAt)}</DataCard.Meta>
                      {selected && (
                        <DataCard.Actions>
                          <Pill variant="approved" className="text-[10px]">
                            Active
                          </Pill>
                        </DataCard.Actions>
                      )}
                    </DataCard>
                  </li>
                );
              })}
              {audienceFilter !== undefined && (
                <li>
                  <Button
                    type="button"
                    variant="outline"
                    size="touch"
                    onClick={() => {
                      setAudienceFilter(undefined);
                      setOffset(0);
                    }}
                    aria-label="Clear audience filter"
                  >
                    Clear audience filter
                  </Button>
                </li>
              )}
            </ul>
          ) : (
            <div className="flex flex-wrap gap-2" aria-label="Audience filter">
              {audiences.map((audience) => (
                <AudienceChip
                  key={audience.id}
                  audience={audience}
                  projectId={projectId}
                  onSelect={handleAudienceSelect}
                  selected={audienceFilter === audience.id}
                  onDeleted={handleAudienceDeleted}
                />
              ))}
              {audienceFilter !== undefined && (
                <button
                  type="button"
                  onClick={() => {
                    setAudienceFilter(undefined);
                    setOffset(0);
                  }}
                  className="inline-flex items-center px-3 py-1.5 rounded-pill border-[1.5px] border-line-strong text-[11px] font-medium uppercase tracking-[0.08em] text-charcoal-soft bg-cream hover:border-charcoal transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange"
                  aria-label="Clear audience filter"
                >
                  Clear
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Stage filter chips — sticky at the top of the scroll surface on
          <md so the founder can re-filter without scrolling back up the
          long user list. The strip remains static at md+ to preserve the
          original layout. The negative horizontal margins absorb the
          parent container's px-4 so the sticky background spans edge to
          edge at narrow widths. */}
      <div
        className="flex flex-wrap gap-2 sticky top-0 z-10 -mx-4 px-4 py-2 bg-cream md:static md:mx-0 md:px-0 md:py-0 md:bg-transparent overflow-x-auto"
        aria-label="Lifecycle stage filter"
      >
        {ALL_STAGES.map((stage) => (
          <button
            key={stage}
            type="button"
            onClick={() => handleStageToggle(stage)}
            aria-pressed={stageFilter === stage}
            className={[
              'inline-flex items-center px-3 py-1.5 rounded-pill border-[1.5px] text-[11px] font-medium uppercase tracking-[0.08em] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange whitespace-nowrap',
              stageFilter === stage
                ? 'bg-charcoal text-cream border-charcoal'
                : 'bg-cream text-charcoal-soft border-charcoal/40 hover:border-charcoal hover:text-charcoal',
            ].join(' ')}
          >
            {stageLabel(stage)}
          </button>
        ))}
        {stageFilter !== undefined && (
          <button
            type="button"
            onClick={() => {
              setStageFilter(undefined);
              setOffset(0);
            }}
            className="inline-flex items-center px-3 py-1.5 rounded-pill border-[1.5px] border-line-strong text-[11px] font-medium uppercase tracking-[0.08em] text-charcoal-soft bg-cream hover:border-charcoal transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange whitespace-nowrap"
            aria-label="Clear stage filter"
          >
            Clear
          </button>
        )}
      </div>

      {error && (
        <p className="text-sm text-rust" role="alert">
          {error}
        </p>
      )}

      {loading && users.length === 0 && <UsersTableSkeleton />}

      {!loading && !error && users.length === 0 && (
        <EmptyCard
          heading={<>No users found.</>}
          description={
            stageFilter !== undefined
              ? 'Try clearing the filter to see all users.'
              : 'Users appear here once your backend starts sending events via the API.'
          }
        />
      )}

      {users.length > 0 && isMobile && (
        /* Mobile (<md): card list. Each user becomes a <DataCard> with
           email as Primary, name + lifecycle stage as Secondary, and the
           created date as Meta. Whole-card tap opens the profile drawer —
           the existing desktop interaction model is preserved (no nav
           change), only the row chrome differs. The list endpoint does
           not surface `engagementScore` or last-event-time today, so we
           lean on the data the route already has (lifecycle stage pill +
           created-on date) rather than introducing a new fetch. */
        <ul className="space-y-2" aria-label="Tracked users">
          {users.map((user) => (
            <li key={user.id}>
              <DataCard
                onClick={() => setSelectedUserId(user.id)}
                ariaLabel={`Open profile for ${user.email ?? user.externalId}`}
              >
                <DataCard.Primary>{user.email ?? user.externalId}</DataCard.Primary>
                <DataCard.Secondary>
                  <span className="flex flex-wrap items-center gap-2">
                    {user.name && <span className="text-charcoal-soft">{user.name}</span>}
                    <Pill variant={stagePillVariant(user.lifecycleStage)} className="text-[10px]">
                      {stageLabel(user.lifecycleStage)}
                    </Pill>
                  </span>
                </DataCard.Secondary>
                <DataCard.Meta>Created {user.createdAt.slice(0, 10)}</DataCard.Meta>
              </DataCard>
            </li>
          ))}
        </ul>
      )}

      {users.length > 0 && !isMobile && (
        <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden">
          {/* Header row */}
          <div
            className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft"
            style={{ gridTemplateColumns: '1fr 140px 130px 100px' }}
          >
            <span>Email / ID</span>
            <span>Name</span>
            <span>Stage</span>
            <span>Created</span>
          </div>

          {users.map((user, i) => (
            <div
              key={user.id}
              role="button"
              tabIndex={0}
              aria-label={`Open profile for ${user.email ?? user.externalId}`}
              onClick={() => setSelectedUserId(user.id)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.preventDefault();
                  setSelectedUserId(user.id);
                }
              }}
              className={[
                'grid px-5 py-3.5 items-center cursor-pointer hover:bg-cream',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange',
                'transition-colors',
                i < users.length - 1 ? 'border-b-[1.5px] border-line' : '',
              ].join(' ')}
              style={{ gridTemplateColumns: '1fr 140px 130px 100px' }}
            >
              <div className="min-w-0">
                <p className="font-medium text-[14px] text-charcoal truncate">
                  {user.email ?? '—'}
                </p>
                <p className="font-mono text-[11px] text-charcoal-soft mt-0.5 truncate">
                  {user.externalId}
                </p>
              </div>
              <div className="text-sm text-charcoal-soft truncate">{user.name ?? '—'}</div>
              <div>
                <Pill variant={stagePillVariant(user.lifecycleStage)}>
                  {stageLabel(user.lifecycleStage)}
                </Pill>
              </div>
              <div className="font-mono text-[12px] text-charcoal-soft">
                {user.createdAt.slice(0, 10)}
              </div>
            </div>
          ))}
        </div>
      )}

      {hasMore && !loading && (
        <div className="text-center">
          <Button variant="outline" size="touch" onClick={handleLoadMore}>
            Load more
          </Button>
        </div>
      )}

      {!loading && total > 0 && (
        <p className="text-xs text-charcoal-soft text-center font-mono">
          Showing {Math.min(offset + users.length, total)} of {total} users
        </p>
      )}

      {projectId && (
        <UserProfileDrawer
          open={selectedUserId !== null}
          onOpenChange={(o) => {
            if (!o) setSelectedUserId(null);
          }}
          projectId={projectId}
          trackedUserId={selectedUserId}
        />
      )}

      {projectId && (
        <CreateAudienceSheet
          open={createAudienceOpen}
          onOpenChange={setCreateAudienceOpen}
          projectId={projectId}
          onCreated={handleAudienceCreated}
        />
      )}
    </div>
  );
}
