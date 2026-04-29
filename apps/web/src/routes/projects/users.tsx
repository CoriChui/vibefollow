// Users route — table of TrackedUser rows with lifecycle stage filter.
import { useEffect, useState } from 'react';
import { listTrackedUsers, type TrackedUser } from '@/lib/users-client';
import type { LifecycleStage } from '@ai-revenue-manager/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const ACTIVE_PROJECT_KEY = 'arm.activeProjectId';
const PAGE_SIZE = 20;

const ALL_STAGES: LifecycleStage[] = [
  'signed_up',
  'onboarding',
  'activated',
  'converted',
  'at_risk',
  'churned',
  'unsubscribed',
];

function stageBadgeClass(stage: LifecycleStage): string {
  switch (stage) {
    case 'signed_up':
      return 'bg-blue-100 text-blue-800 border-blue-200';
    case 'onboarding':
      return 'bg-indigo-100 text-indigo-800 border-indigo-200';
    case 'activated':
      return 'bg-green-100 text-green-800 border-green-200';
    case 'converted':
      return 'bg-emerald-100 text-emerald-800 border-emerald-200';
    case 'at_risk':
      return 'bg-orange-100 text-orange-800 border-orange-200';
    case 'churned':
      return 'bg-red-100 text-red-800 border-red-200';
    case 'unsubscribed':
      return 'bg-gray-100 text-gray-600 border-gray-200';
  }
}

export function Users() {
  const projectId = localStorage.getItem(ACTIVE_PROJECT_KEY);
  const [users, setUsers] = useState<TrackedUser[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [stageFilter, setStageFilter] = useState<LifecycleStage | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function fetchUsers(id: string, stage: LifecycleStage | undefined, off: number) {
    setLoading(true);
    try {
      const result = await listTrackedUsers(id, {
        lifecycleStage: stage,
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
    void fetchUsers(projectId, stageFilter, offset);
  }, [projectId, stageFilter, offset]); // fetchUsers is stable (inline fn recreated per render)

  function handleStageToggle(stage: LifecycleStage) {
    setOffset(0);
    setStageFilter((prev) => (prev === stage ? undefined : stage));
  }

  function handleLoadMore() {
    setOffset((prev) => prev + PAGE_SIZE);
  }

  const hasMore = offset + users.length < total;

  return (
    <div className="min-h-screen bg-gray-50 py-8 px-6">
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl font-semibold text-gray-900">Tracked Users</h1>
          <p className="mt-1 text-sm text-gray-500">
            All users tracked in this project, filterable by lifecycle stage.
          </p>
        </div>

        {/* Stage filter chips */}
        <div className="flex flex-wrap gap-2" aria-label="Lifecycle stage filter">
          {ALL_STAGES.map((stage) => (
            <button
              key={stage}
              type="button"
              onClick={() => handleStageToggle(stage)}
              aria-pressed={stageFilter === stage}
              className={`rounded-full px-3 py-1 text-xs font-medium border transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                stageFilter === stage
                  ? stageBadgeClass(stage)
                  : 'bg-white text-gray-600 border-gray-300 hover:border-gray-400'
              }`}
            >
              {stage.replace('_', ' ')}
            </button>
          ))}
          {stageFilter !== undefined && (
            <button
              type="button"
              onClick={() => {
                setStageFilter(undefined);
                setOffset(0);
              }}
              className="rounded-full px-3 py-1 text-xs font-medium border border-gray-300 text-gray-500 bg-white hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
              aria-label="Clear stage filter"
            >
              Clear filter
            </button>
          )}
        </div>

        {error && (
          <p className="text-sm text-red-600" role="alert">
            {error}
          </p>
        )}

        {loading && <p className="text-sm text-gray-500">Loading users…</p>}

        {!loading && !error && users.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center">
            <p className="text-gray-500">No users found.</p>
            {stageFilter !== undefined && (
              <p className="mt-1 text-sm text-gray-400">
                Try clearing the filter to see all users.
              </p>
            )}
          </div>
        )}

        {users.length > 0 && (
          <div className="overflow-x-auto rounded-lg border border-gray-200 bg-white">
            <table className="min-w-full divide-y divide-gray-200">
              <thead className="bg-gray-50">
                <tr>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                  >
                    Email / ID
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                  >
                    Name
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                  >
                    Stage
                  </th>
                  <th
                    scope="col"
                    className="px-4 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider"
                  >
                    Created
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100">
                {users.map((user) => (
                  <tr key={user.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-4 py-3 text-sm text-gray-900">
                      <p className="font-medium">{user.email ?? '—'}</p>
                      <p className="text-xs text-gray-400 font-mono">{user.externalId}</p>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-600">{user.name ?? '—'}</td>
                    <td className="px-4 py-3">
                      <Badge className={stageBadgeClass(user.lifecycleStage)}>
                        {user.lifecycleStage.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-sm text-gray-400">
                      {user.createdAt.slice(0, 10)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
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
          <p className="text-xs text-gray-400 text-center">
            Showing {Math.min(offset + users.length, total)} of {total} users
          </p>
        )}
      </div>
    </div>
  );
}
