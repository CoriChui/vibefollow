// Skeleton — neutral placeholder rectangle used during page loads.
// Renders a single `<div>` with a subtle pulsing background. The shape /
// dimensions are controlled entirely by the caller through `className`
// (height, width, rounded-*, etc.); the only baked-in styling is the
// pulse animation and a cream-deep tint that fits the project palette.
//
// Pairs with the existing in-card skeleton style used by `project-card.tsx`
// (`bg-cream-deep animate-pulse`), so detection logic (`.animate-pulse`)
// continues to work.

import type { HTMLAttributes } from 'react';
import { cn } from '@/lib/utils';

export type SkeletonProps = HTMLAttributes<HTMLDivElement>;

export function Skeleton({ className, ...rest }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded bg-cream-deep', className)}
      {...rest}
    />
  );
}
