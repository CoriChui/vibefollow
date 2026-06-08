import type { ReactNode } from 'react';

/** Small mono sub-label inside a settings sub-panel (demoted from the old Eyebrow). */
export function PanelLabel({ children }: { children: ReactNode }) {
  return (
    <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-charcoal-soft">
      {children}
    </p>
  );
}
