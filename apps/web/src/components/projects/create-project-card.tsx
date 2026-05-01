import { cn } from '@/lib/utils';

export interface CreateProjectCardProps {
  oversized?: boolean;
  onClick: () => void;
}

export function CreateProjectCard({ oversized, onClick }: CreateProjectCardProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Create project"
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
      <span className="font-serif font-bold text-[24px] text-charcoal [font-variation-settings:'opsz'_24,'SOFT'_50]">
        Create project
      </span>
    </button>
  );
}
