// Users route — mid-century redesign. Data hooks, filters, and columns unchanged.
import { useEffect, useState } from 'react';
import { useChatContext } from '@/lib/chat-context';
import { listTrackedUsers, type TrackedUser } from '@/lib/users-client';
import type { LifecycleStage } from '@ai-revenue-manager/shared';
import { Pill } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { SectionHead } from '@/components/ui/section-head';
import { EmptyCard } from '@/components/ui/empty-card';
import { AudienceChip } from '@/components/audience-chip';
import { UserProfileDrawer } from '@/components/user-profile-drawer';
import { listAudiences, type Audience } from '@/lib/api/audiences';
import { Skeleton } from '@/components/ui/skeleton';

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
      {/* Header row */}
      <div
        className="grid px-5 py-2.5 bg-cream-warm border-b-[1.5px] border-charcoal"
        style={{ gridTemplateColumns: '1fr 140px 130px 100px' }}
      >
        <Skeleton className="h-[10px] w-24" />
        <Skeleton className="h-[10px] w-16" />
        <Skeleton className="h-[10px] w-14" />
        <Skeleton className="h-[10px] w-16" />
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

export function Users() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [users, setUsers] = useState<TrackedUser[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [stageFilter, setStageFilter] = useState<LifecycleStage | undefined>(undefined);
  const [audienceFilter, setAudienceFilter] = useState<string | undefined>(undefined);
  const [audiences, setAudiences] = useState<Audience[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // Selected user id for the profile drawer; null = drawer closed.
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [, setChatContext] = useChatContext();

  useEffect(() => {
    setChatContext({ kind: 'queue', filter: { lifecycleStage: stageFilter } });
    return () => setChatContext({ kind: 'none' });
  }, [stageFilter, setChatContext]);

  // Load audiences for the chip strip
  useEffect(() => {
    if (!projectId) return;
    void listAudiences(projectId)
      .then(setAudiences)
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
    setLoading(true);
    try {
      const result = await listTrackedUsers(id, {
        lifecycleStage: stage,
        audienceId: audience,
        offset: off,
        limit: PAGE_SIZE,
      });
      setUsers(result.data);
      setTotal(result.meta.pagination.total);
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

  function handleLoadMore() {
    setOffset((prev) => prev + PAGE_SIZE);
  }

  const hasMore = offset + users.length < total;

  return (
    <div className="py-12 px-8 lg:px-12 space-y-8">
      <SectionHead
        eyebrow="§ 03 — Tracked Users"
        heading={
          <>
            {total > 0 ? (
              <>
                {total.toLocaleString()} users in the <em>pipeline.</em>
              </>
            ) : (
              <>
                No users <em>yet.</em>
              </>
            )}
          </>
        }
        sub="All users tracked in this project, filterable by lifecycle stage."
      />

      {/* Audience chip strip */}
      {projectId && (
        <div className="space-y-1.5">
          <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
            Saved audiences
          </p>
          {audiences.length === 0 ? (
            <p className="text-[12px] text-charcoal-soft italic">
              Save a segment from chat or via the predicate editor.
            </p>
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

      {/* Stage filter chips */}
      <div className="flex flex-wrap gap-2" aria-label="Lifecycle stage filter">
        {ALL_STAGES.map((stage) => (
          <button
            key={stage}
            type="button"
            onClick={() => handleStageToggle(stage)}
            aria-pressed={stageFilter === stage}
            className={[
              'inline-flex items-center px-3 py-1.5 rounded-pill border-[1.5px] text-[11px] font-medium uppercase tracking-[0.08em] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange',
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
            className="inline-flex items-center px-3 py-1.5 rounded-pill border-[1.5px] border-line-strong text-[11px] font-medium uppercase tracking-[0.08em] text-charcoal-soft bg-cream hover:border-charcoal transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-orange"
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

      {users.length > 0 && (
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
          <Button variant="outline" onClick={handleLoadMore}>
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
    </div>
  );
}
