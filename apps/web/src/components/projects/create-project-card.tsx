import { cn } from '@/lib/utils';

export interface CreateProjectCardProps {
  oversized?: boolean;
  onClick: () => void;
  /** Override the default "Create project" label — used at-cap to point to billing. */
  label?: string;
  /** Aria label override; defaults to label. */
  ariaLabel?: string;
}

export function CreateProjectCard({
  oversized,
  onClick,
  label = 'Create project',
  ariaLabel,
}: CreateProjectCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={ariaLabel ?? label}
      className={cn(
        'flex flex-col items-center justify-center gap-3 border-dashed border-[1.5px] border-line-strong rounded-card',
        'cursor-pointer transition-colors hover:border-charcoal hover:bg-cream-warm',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange',
        oversized ? 'col-span-full p-16 min-h-[280px]' : 'p-10 min-h-[260px]',
      )}
    >
      <div className="w-14 h-14 grid place-items-center bg-mustard/10 rounded-full">
        <span className="font-serif font-bold text-[32px] leading-none text-mustard" aria-hidden>
          +
        </span>
      </div>
      <span className="font-serif font-bold text-[24px] text-charcoal text-center px-4 [font-variation-settings:'opsz'_24,'SOFT'_50]">
        {label}
      </span>
    </button>
  );
}
