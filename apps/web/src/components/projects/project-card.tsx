import type { Project } from '@/lib/auth-client';
import type { ProjectStats } from '@/lib/projects-stats-client';
import { Pill } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

export interface ProjectCardProps {
  project: Project;
  stats: ProjectStats | 'loading' | 'error';
  isActive: boolean;
  onSelect: () => void;
}

function UrgencyDot() {
  return (
    <span
      className="inline-block w-1.5 h-1.5 rounded-full bg-orange mr-1.5 align-middle"
      aria-label="Needs attention"
    />
  );
}

function StatSkeleton() {
  return (
    <div className="space-y-1.5">
      <span className="block h-7 w-12 rounded bg-cream-deep animate-pulse" />
      <span className="block h-3 w-16 rounded bg-cream-deep animate-pulse" />
    </div>
  );
}

interface InlineStatProps {
  value: React.ReactNode;
  label: string;
  urgent?: boolean;
}

function InlineStat({ value, label, urgent }: InlineStatProps) {
  return (
    <div className="space-y-0.5">
      <div className="font-serif font-bold text-[32px] leading-none text-charcoal">
        {urgent && typeof value === 'number' && value > 0 && <UrgencyDot />}
        {value}
      </div>
      <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
        {label}
      </div>
    </div>
  );
}

function statusVariant(status: string): 'approved' | 'skipped' {
  return status === 'active' ? 'approved' : 'skipped';
}

export function ProjectCard({ project, stats, isActive, onSelect }: ProjectCardProps) {
  const isLoading = stats === 'loading';
  const isError = stats === 'error';

  const fmt = (n: number | null) => (n === null ? '—' : String(n));
  const fmtRate = (n: number | null) => (n === null ? '—' : `${n}%`);

  return (
    <article
      aria-label={project.name}
      onClick={onSelect}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
      tabIndex={0}
      role="button"
      className={cn(
        'relative bg-paper border-[1.5px] border-charcoal rounded-card p-8 lg:p-10 cursor-pointer min-h-[260px]',
        'transition-all hover:shadow-stamp focus-visible:outline-none focus-visible:ring-2',
        'focus-visible:ring-orange motion-safe:hover:-translate-y-0.5',
        isActive && 'ring-[1.5px] ring-orange ring-offset-2 ring-offset-cream',
      )}
    >
      {/* Header */}
      <div className="mb-7 space-y-2">
        <h3 className="font-serif font-bold text-[32px] leading-tight text-charcoal [font-variation-settings:'opsz'_28,'SOFT'_50]">
          {project.name}
        </h3>
        <Pill variant={statusVariant(project.status)}>{project.status}</Pill>
      </div>

      {/* Stats grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-6">
        {isLoading ? (
          <>
            <StatSkeleton />
            <StatSkeleton />
            <StatSkeleton />
            <StatSkeleton />
          </>
        ) : isError ? (
          <>
            <InlineStat value="—" label="Pending drafts" />
            <InlineStat value="—" label="Replies waiting" />
            <InlineStat value="—" label="Sent this month" />
            <InlineStat value="—" label="Reply rate" />
          </>
        ) : (
          <>
            <InlineStat
              value={fmt(stats.pendingDrafts)}
              label="Pending drafts"
              urgent={stats.pendingDrafts !== null && stats.pendingDrafts > 0}
            />
            <InlineStat
              value={fmt(stats.repliesWaiting)}
              label="Replies waiting"
              urgent={stats.repliesWaiting !== null && stats.repliesWaiting > 0}
            />
            <InlineStat value={fmt(stats.sentThisMonth)} label="Sent this month" />
            <InlineStat value={fmtRate(stats.replyRatePct)} label="Reply rate" />
          </>
        )}
      </div>

      {isError && <p className="mt-3 text-[11px] font-mono text-rust">stats unavailable</p>}
    </article>
  );
}
