/**
 * Skeleton registry — maps skeleton names to their MJML source strings.
 *
 * Sources are read synchronously at module load from the co-located .mjml files.
 * `__dirname` is used for path resolution; ts-jest exposes it in CommonJS mode,
 * and NestJS runs in CommonJS (tsc compiles to CJS via NestJS build pipeline).
 *
 * Note: the tsconfig `module: NodeNext` applies to the type-level resolution only;
 * `nest build` and `ts-jest` both emit CommonJS, so `__dirname` is always available.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { BrandVibe } from '@prisma/client';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type SkeletonName = 'minimal' | 'branded-card' | 'editorial' | 'plain';

// ---------------------------------------------------------------------------
// Skeleton sources — loaded at module initialisation
// ---------------------------------------------------------------------------

const SKELETON_DIR: string = __dirname;

function loadSkeleton(filename: string): string {
  return readFileSync(resolve(SKELETON_DIR, filename), 'utf-8');
}

export const SKELETON_SOURCES: Record<SkeletonName, string> = {
  minimal: loadSkeleton('minimal.mjml'),
  'branded-card': loadSkeleton('branded-card.mjml'),
  editorial: loadSkeleton('editorial.mjml'),
  plain: loadSkeleton('plain.mjml'),
};

// ---------------------------------------------------------------------------
// Vibe → skeleton priority list
// ---------------------------------------------------------------------------

export const VIBE_TO_SKELETONS: Record<BrandVibe, SkeletonName[]> = {
  minimal: ['minimal', 'plain', 'editorial'],
  branded_card: ['branded-card', 'minimal', 'editorial'],
  editorial: ['editorial', 'branded-card', 'plain'],
  plain: ['plain', 'minimal'],
};
