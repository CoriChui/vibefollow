import { cn } from '@/lib/utils';

interface UsageMeterProps {
  spentMicroUsd: number;
  monthlyCapMicroUsd: number;
}

function getBarColor(pct: number): string {
  if (pct > 0.95) return 'bg-rust';
  if (pct > 0.8) return 'bg-mustard';
  return 'bg-teal';
}

export function UsageMeter({ spentMicroUsd, monthlyCapMicroUsd }: UsageMeterProps) {
  const pct = monthlyCapMicroUsd > 0 ? Math.min(spentMicroUsd / monthlyCapMicroUsd, 1) : 0;
  const pctDisplay = Math.round(pct * 100);
  const barColor = getBarColor(pct);

  return (
    <div className="flex items-center gap-2 min-w-0" aria-label="Monthly chat usage">
      <div
        className="h-1.5 w-24 rounded-full bg-line overflow-hidden shrink-0"
        role="progressbar"
        aria-valuenow={pctDisplay}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        <div
          className={cn('h-full rounded-full transition-all', barColor)}
          style={{ width: `${pctDisplay}%` }}
        />
      </div>
      <span className={cn('text-[10px] font-mono shrink-0', barColor.replace('bg-', 'text-'))}>
        {pctDisplay}%
      </span>
    </div>
  );
}
