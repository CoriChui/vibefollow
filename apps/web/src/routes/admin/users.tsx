/**
 * /admin/users — paginated roster of every founder.
 *
 * Admin-only (gated server-side by ADMIN_EMAILS). Lists all founders with
 * per-founder rollups (projects, events, drafts, sent) and a plan badge.
 * Clicking a row opens the full per-founder detail view. Replaces the manual
 * DB spelunking we used to do for user inspection.
 */

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { DateTime } from 'luxon';
import {
  listAdminUsers,
  type AdminUserRow,
  type AdminUsersListResponse,
} from '../../lib/admin-users-client';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Pill, type BadgeProps } from '@/components/ui/badge';
import { SectionHead } from '@/components/ui/section-head';
import { Skeleton } from '@/components/ui/skeleton';
import { Button } from '@/components/ui/button';

const PAGE_SIZE = 25;

function planVariant(plan: AdminUserRow['plan']): BadgeProps['variant'] {
  if (plan === 'trial') return 'pending';
  if (plan === 'enterprise') return 'sent';
  return 'approved';
}

function fmtDate(iso: string | null): string {
  if (iso === null) return '—';
  const dt = DateTime.fromISO(iso);
  return dt.isValid ? dt.toFormat('dd LLL yyyy') : '—';
}

// Literal Tailwind class strings (not interpolated) so the JIT compiler can
// see them. The header / skeleton / row grids must stay in lockstep.
const HEADER_GRID =
  'hidden md:grid md:grid-cols-[2fr_1.2fr_0.8fr_1fr_1fr_0.6fr_0.6fr_0.6fr_0.6fr_0.7fr]';
const ROW_GRID =
  'grid grid-cols-1 md:grid-cols-[2fr_1.2fr_0.8fr_1fr_1fr_0.6fr_0.6fr_0.6fr_0.6fr_0.7fr]';

const COLUMNS = [
  'Email',
  'Name',
  'Plan',
  'Signed up',
  'Last login',
  'Projects',
  'Events',
  'Drafts',
  'Sent',
  'Origin',
];

function UsersSkeleton() {
  return (
    <div
      className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper"
      aria-busy="true"
    >
      <div
        className={`${HEADER_GRID} gap-4 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft`}
      >
        {COLUMNS.map((c, i) => (
          <span key={c} className={i >= 5 ? 'text-right' : ''}>
            {c}
          </span>
        ))}
      </div>
      {Array.from({ length: 8 }).map((_, i) => (
        <div
          key={i}
          className={`${ROW_GRID} gap-2 md:gap-4 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center`}
        >
          <Skeleton className="h-4 w-44" />
          <Skeleton className="h-4 w-28" />
          <Skeleton className="h-[22px] w-16 rounded-pill" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-20" />
          <Skeleton className="h-4 w-8 md:ml-auto" />
          <Skeleton className="h-4 w-8 md:ml-auto" />
          <Skeleton className="h-4 w-8 md:ml-auto" />
          <Skeleton className="h-4 w-8 md:ml-auto" />
          <Skeleton className="h-4 w-12 md:ml-auto" />
        </div>
      ))}
    </div>
  );
}

function Cell({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="md:text-right text-charcoal tabular-nums">
      <span className="md:hidden font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft mr-2">
        {label}
      </span>
      {value}
    </div>
  );
}

export function AdminUsers() {
  const navigate = useNavigate();
  const [resp, setResp] = useState<AdminUsersListResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [offset, setOffset] = useState(0);
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');

  // Debounce the search box; resetting offset to 0 whenever the term changes.
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      setSearch(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    };
  }, [searchInput]);

  useEffect(() => {
    let cancelled = false;
    setResp(null);
    setError(null);
    void listAdminUsers({ offset, limit: PAGE_SIZE, search })
      .then((data) => {
        if (!cancelled) setResp(data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      });
    return () => {
      cancelled = true;
    };
  }, [offset, search]);

  const rows = resp?.data ?? [];
  const total = resp?.meta.pagination.total ?? 0;
  const count = rows.length;
  const hasPrev = offset > 0;
  const hasNext = offset + count < total;

  const footerLabel = useMemo(() => {
    if (count === 0) return `Showing 0 of ${total}`;
    return `Showing ${offset + 1}–${offset + count} of ${total}`;
  }, [offset, count, total]);

  return (
    <div className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6">
      <SectionHead
        eyebrow="Admin"
        heading={
          <>
            All <em>founders</em>
          </>
        }
        sub="Every signed-up founder with per-account rollups. Click a row for the full profile."
        className="mb-2"
      />

      {/* Search */}
      <div className="max-w-sm">
        <Input
          type="search"
          placeholder="Search by email or name…"
          value={searchInput}
          onChange={(e) => setSearchInput(e.target.value)}
          aria-label="Search founders"
        />
      </div>

      {error !== null && (
        <Card variant="paper" className="p-4 md:p-5 border-rust">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
        </Card>
      )}

      {resp === null && error === null && <UsersSkeleton />}

      {resp !== null && (
        <>
          {rows.length === 0 ? (
            <Card variant="paper" className="p-12 text-center">
              <p className="text-sm text-charcoal-soft">
                {search ? 'No founders match that search.' : 'No founders yet.'}
              </p>
            </Card>
          ) : (
            <div className="border-[1.5px] border-charcoal rounded-card overflow-hidden bg-paper">
              <div
                className={`${HEADER_GRID} gap-4 px-5 py-3 bg-cream-warm border-b-[1.5px] border-charcoal font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft`}
              >
                {COLUMNS.map((c, i) => (
                  <span key={c} className={i >= 5 ? 'text-right' : ''}>
                    {c}
                  </span>
                ))}
              </div>
              {rows.map((row) => (
                <div
                  key={row.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/admin/users/${row.id}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/admin/users/${row.id}`);
                    }
                  }}
                  className={`${ROW_GRID} gap-2 md:gap-4 px-5 py-4 border-b-[1.5px] border-line last:border-b-0 items-center cursor-pointer hover:bg-cream-warm transition-colors`}
                >
                  <div className="min-w-0 font-medium text-charcoal truncate">{row.email}</div>
                  <div className="min-w-0 text-charcoal-soft truncate">{row.name ?? '—'}</div>
                  <div>
                    <Pill variant={planVariant(row.plan)}>{row.plan}</Pill>
                  </div>
                  <Cell label="Signed up" value={fmtDate(row.createdAt)} />
                  <Cell label="Last login" value={fmtDate(row.lastLoginAt)} />
                  <Cell label="Projects" value={row.projectCount.toLocaleString()} />
                  <Cell label="Events" value={row.totalEvents.toLocaleString()} />
                  <Cell label="Drafts" value={row.totalDrafts.toLocaleString()} />
                  <Cell label="Sent" value={row.totalSent.toLocaleString()} />
                  <Cell label="Origin" value={row.viaDemo ? 'Demo' : 'Organic'} />
                </div>
              ))}
            </div>
          )}

          {/* Pagination footer */}
          <div className="flex items-center justify-between gap-4 flex-wrap">
            <span className="font-mono text-[11px] uppercase tracking-[0.18em] text-charcoal-soft">
              {footerLabel}
            </span>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                disabled={!hasPrev}
                onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
              >
                Prev
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={!hasNext}
                onClick={() => setOffset((o) => o + PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
