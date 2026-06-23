/**
 * /admin/users/:id — full per-founder profile.
 *
 * Admin-only (gated server-side by ADMIN_EMAILS). Surfaces the founder's
 * account header plus one card per project with every operational field
 * (onboarding, strategy, KB, drafts-by-status, domain/DKIM, enrollments).
 * Replaces the manual DB spelunking we used to do for user inspection.
 */

import { useEffect, useState, type ReactNode } from 'react';
import { Link, useParams } from 'react-router';
import { DateTime } from 'luxon';
import {
  getAdminUser,
  type AdminUserDetail,
  type AdminUserProjectDetail,
} from '../../lib/admin-users-client';
import { Card } from '@/components/ui/card';
import { Eyebrow } from '@/components/ui/eyebrow';
import { Pill, type BadgeProps } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';

function planVariant(plan: AdminUserDetail['plan']): BadgeProps['variant'] {
  if (plan === 'trial') return 'pending';
  if (plan === 'enterprise') return 'sent';
  return 'approved';
}

function fmtDate(iso: string | null): string {
  if (iso === null) return '—';
  const dt = DateTime.fromISO(iso);
  return dt.isValid ? dt.toFormat('dd LLL yyyy, HH:mm') : '—';
}

function Field({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="space-y-1">
      <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
        {label}
      </div>
      <div className="text-sm text-charcoal break-words">{value}</div>
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/admin/users"
      aria-label="Back to users"
      className="inline-flex items-center gap-1.5 text-sm text-charcoal-soft hover:text-charcoal no-underline"
    >
      <span aria-hidden="true">←</span> Back to users
    </Link>
  );
}

function DetailSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true">
      <Card variant="paper" className="p-6 md:p-8 space-y-4">
        <Skeleton className="h-6 w-48" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </Card>
      <Card variant="paper" className="p-6 md:p-8 space-y-4">
        <Skeleton className="h-5 w-40" />
        <div className="grid grid-cols-2 md:grid-cols-4 gap-6">
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-10 w-full" />
          ))}
        </div>
      </Card>
    </div>
  );
}

function ProjectCard({ project }: { project: AdminUserProjectDetail }) {
  const byStatus = Object.entries(project.drafts.byStatus).filter(([, n]) => n > 0);
  return (
    <Card variant="paper" className="p-6 md:p-8 space-y-5">
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h3 className="font-serif font-bold text-[20px] leading-tight text-charcoal">
            {project.name}
          </h3>
          {project.homepageUrl && (
            <a
              href={project.homepageUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[12px] font-mono text-charcoal-soft hover:text-charcoal break-all"
            >
              {project.homepageUrl}
            </a>
          )}
        </div>
        <Pill variant="sent">{project.status}</Pill>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-5">
        <Field label="Created" value={fmtDate(project.createdAt)} />
        <Field label="Onboarding step" value={project.onboardingCompletedStep} />
        <Field label="Strategy" value={project.draftGenerationStrategy ?? '—'} />
        <Field label="Language" value={project.language ?? '—'} />

        <Field label="Vibe" value={project.vibe ?? '—'} />
        <Field label="Brand scraped" value={fmtDate(project.brandScrapedAt)} />
        <Field label="KB sources" value={project.kbSources.toLocaleString()} />
        <Field label="KB chunks" value={project.kbChunks.toLocaleString()} />

        <Field label="Tracked users" value={project.trackedUsers.toLocaleString()} />
        <Field label="Events" value={project.events.toLocaleString()} />
        <Field label="Drafts" value={project.drafts.total.toLocaleString()} />
        <Field label="Emails sent" value={project.emailsSent.toLocaleString()} />

        <Field label="Active enrollments" value={project.activeEnrollments.toLocaleString()} />
        <Field label="Mailing address" value={project.mailingAddressSet ? '✓ set' : '✗ not set'} />
        <Field
          label="Domain"
          value={
            project.domain ? (
              <span className="inline-flex items-center gap-1.5">
                {project.domain.name}
                <span className={project.domain.dkimVerified ? 'text-teal-deep' : 'text-rust'}>
                  {project.domain.dkimVerified ? '✓ DKIM' : '✗ DKIM'}
                </span>
              </span>
            ) : (
              '—'
            )
          }
        />
      </div>

      <div className="space-y-2 pt-2 border-t-[1.5px] border-line">
        <div className="font-mono text-[10px] uppercase tracking-[0.18em] text-charcoal-soft">
          Drafts by status
        </div>
        {byStatus.length === 0 ? (
          <span className="text-sm text-charcoal-soft">No drafts yet.</span>
        ) : (
          <div className="flex flex-wrap gap-2">
            {byStatus.map(([status, n]) => (
              <Pill key={status} variant="skipped">
                {status}: {n}
              </Pill>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

export function AdminUserDetailPage() {
  const { id } = useParams<{ id: string }>();
  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (id === undefined) return;
    let cancelled = false;
    setUser(null);
    setError(null);
    void getAdminUser(id)
      .then((resp) => {
        if (!cancelled) setUser(resp.data);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load');
      });
    return () => {
      cancelled = true;
    };
  }, [id]);

  return (
    <div className="py-6 px-4 md:py-8 md:px-8 lg:px-12 space-y-6">
      <BackLink />

      {error !== null && (
        <Card variant="paper" className="p-6 md:p-8 border-rust text-center space-y-2">
          <p className="text-sm text-rust" role="alert">
            {error}
          </p>
          <p className="text-sm text-charcoal-soft">This founder could not be loaded.</p>
        </Card>
      )}

      {user === null && error === null && <DetailSkeleton />}

      {user !== null && (
        <>
          {/* Header card */}
          <Card variant="paper" className="p-6 md:p-8 space-y-5">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div className="min-w-0">
                <Eyebrow tone="teal" prefix="none">
                  Founder
                </Eyebrow>
                <h1 className="font-serif font-bold text-[28px] leading-tight tracking-[-0.02em] text-charcoal mt-1">
                  {user.name ?? user.email}
                </h1>
                {user.name && (
                  <p className="text-[13px] font-mono text-charcoal-soft mt-1 break-all">
                    {user.email}
                  </p>
                )}
              </div>
              <Pill variant={planVariant(user.plan)}>{user.plan}</Pill>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-x-6 gap-y-5">
              <Field label="Status" value={user.status} />
              <Field label="Auth method" value={user.authMethod} />
              <Field label="Signed up" value={fmtDate(user.createdAt)} />
              <Field label="Last login" value={fmtDate(user.lastLoginAt)} />
              <Field label="Plan expires" value={fmtDate(user.planExpiresAt)} />
              <Field label="Origin" value={user.viaDemo ? 'Demo' : 'Organic'} />
              {user.viaDemo && <Field label="Demo domain" value={user.demoDomain ?? '—'} />}
            </div>
          </Card>

          {/* Projects */}
          <div className="space-y-2">
            <Eyebrow tone="rust">Projects ({user.projects.length})</Eyebrow>
          </div>
          {user.projects.length === 0 ? (
            <Card variant="paper" className="p-12 text-center">
              <p className="text-sm text-charcoal-soft">No projects yet.</p>
            </Card>
          ) : (
            <div className="space-y-6">
              {user.projects.map((project) => (
                <ProjectCard key={project.id} project={project} />
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
