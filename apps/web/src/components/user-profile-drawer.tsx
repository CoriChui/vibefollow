import { useEffect, useState } from 'react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetBody,
  SheetTitle,
  SheetClose,
} from '@/components/ui/sheet';
import { Pill } from '@/components/ui/badge';
import {
  getTrackedUserProfile,
  type TrackedUserProfile,
  type KeyActionProgress,
} from '@/lib/users-client';
import type { LifecycleStage } from '@ai-revenue-manager/shared';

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

interface UserProfileDrawerProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  projectId: string;
  trackedUserId: string | null;
}

export function UserProfileDrawer({
  open,
  onOpenChange,
  projectId,
  trackedUserId,
}: UserProfileDrawerProps) {
  const [profile, setProfile] = useState<TrackedUserProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !trackedUserId) {
      setProfile(null);
      setError(null);
      return;
    }
    let cancelled = false;
    setLoading(true);
    setError(null);
    void getTrackedUserProfile(projectId, trackedUserId)
      .then((p) => {
        if (!cancelled) setProfile(p);
      })
      .catch((err: unknown) => {
        if (!cancelled) setError(err instanceof Error ? err.message : 'Failed to load profile');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, projectId, trackedUserId]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent>
        <SheetHeader>
          <SheetTitle className="truncate">
            {profile?.email ?? profile?.externalUserId ?? 'User profile'}
          </SheetTitle>
          <SheetClose
            className="rounded-full h-6 w-6 grid place-items-center text-charcoal-soft hover:text-charcoal hover:bg-cream-warm transition-colors"
            aria-label="Close profile"
          >
            ✕
          </SheetClose>
        </SheetHeader>

        <SheetBody className="px-5 py-5">
          {loading && (
            <p className="text-sm text-charcoal-soft font-mono py-8 text-center">Loading…</p>
          )}

          {error && !loading && (
            <p className="text-sm text-rust font-mono py-8 text-center" role="alert">
              {error}
            </p>
          )}

          {profile && !loading && (
            <div className="space-y-5">
              {/* ── Stage + score row ───────────────────────────────────── */}
              <section className="flex flex-wrap items-center gap-3">
                <Pill variant={stagePillVariant(profile.lifecycleStage)}>
                  {stageLabel(profile.lifecycleStage)}
                </Pill>
                <span className="text-[12px] font-mono text-charcoal-soft">
                  Engagement <strong className="text-charcoal">{profile.engagementScore}</strong>
                </span>
                {profile.timezone && (
                  <span className="text-[12px] font-mono text-charcoal-soft">
                    TZ <strong className="text-charcoal">{profile.timezone}</strong>
                  </span>
                )}
              </section>

              {/* ── Identity ─────────────────────────────────────────────── */}
              <section className="space-y-1.5 border-[1.5px] border-line rounded-card p-4 bg-cream-warm">
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
                  Identity
                </div>
                <Row label="Email" value={profile.email ?? '—'} mono={false} />
                <Row label="External ID" value={profile.externalUserId} mono={true} />
                <Row label="Tracked-user ID" value={profile.id} mono={true} />
              </section>

              {/* ── Activity ─────────────────────────────────────────────── */}
              <section className="space-y-1.5 border-[1.5px] border-line rounded-card p-4 bg-cream-warm">
                <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
                  Activity
                </div>
                <Row
                  label="Last event"
                  value={
                    profile.lastEventAt
                      ? `${profile.lastEventAt.slice(0, 19).replace('T', ' ')} UTC`
                      : '—'
                  }
                  mono={true}
                />
                <Row
                  label="Days since"
                  value={
                    profile.daysSinceLastEvent != null ? String(profile.daysSinceLastEvent) : '—'
                  }
                  mono={true}
                />
                <Row label="Created" value={profile.createdAt.slice(0, 10)} mono={true} />
                <Row label="Updated" value={profile.updatedAt.slice(0, 10)} mono={true} />
              </section>

              {/* ── Key actions done ─────────────────────────────────────── */}
              <KeyActionsBlock
                title="Key actions completed"
                eyebrow="Done"
                items={profile.keyActionsDone}
                emptyCopy="No key actions completed yet."
              />

              {/* ── Key actions missing ──────────────────────────────────── */}
              <KeyActionsBlock
                title="Still missing"
                eyebrow="Missing"
                items={profile.keyActionsMissing}
                emptyCopy="All required key actions satisfied."
              />
            </div>
          )}
        </SheetBody>
      </SheetContent>
    </Sheet>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono: boolean }) {
  return (
    <div className="flex items-baseline gap-2 min-w-0">
      <span className="text-[11px] font-mono text-charcoal-soft uppercase tracking-[0.06em] shrink-0 w-32">
        {label}
      </span>
      <span
        className={[
          'text-[13px] truncate min-w-0',
          mono ? 'font-mono text-charcoal' : 'text-charcoal',
        ].join(' ')}
        title={value}
      >
        {value}
      </span>
    </div>
  );
}

function KeyActionsBlock({
  title,
  eyebrow,
  items,
  emptyCopy,
}: {
  title: string;
  eyebrow: string;
  items: KeyActionProgress[];
  emptyCopy: string;
}) {
  return (
    <section className="space-y-2 border-[1.5px] border-line rounded-card p-4 bg-cream-warm">
      <div className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
        {eyebrow} · {title}
      </div>
      {items.length === 0 ? (
        <p className="text-[12px] text-charcoal-soft font-mono">{emptyCopy}</p>
      ) : (
        <ul className="space-y-1.5">
          {items.map((k) => (
            <li
              key={k.name}
              className="flex items-center justify-between gap-3 text-[13px]"
              data-satisfied={k.satisfied}
            >
              <span className="font-mono text-charcoal truncate min-w-0">{k.name}</span>
              <span className="font-mono text-[11px] text-charcoal-soft shrink-0">
                {k.count}/{k.requiredCount}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
