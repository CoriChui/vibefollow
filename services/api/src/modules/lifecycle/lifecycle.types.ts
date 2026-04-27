import type { LifecycleStage } from '@ai-revenue-manager/shared';

export type LifecycleStageType = LifecycleStage;

export type KeyActionProgress = {
  name: string;
  count: number;
  requiredCount: number;
  satisfied: boolean;
};

export type RecomputeResult = {
  stage: LifecycleStageType;
  engagementScore: number;
  keyActionsDone: KeyActionProgress[];
  keyActionsMissing: KeyActionProgress[];
  changed: boolean; // true if stage or score actually changed
};

export type TrackedUserProfile = {
  id: string;
  externalUserId: string;
  email: string | null;
  timezone: string | null;
  lifecycleStage: LifecycleStageType;
  engagementScore: number;
  lastEventAt: string | null; // ISO
  daysSinceLastEvent: number | null;
  keyActionsDone: KeyActionProgress[];
  keyActionsMissing: KeyActionProgress[];
  createdAt: string; // ISO
  updatedAt: string; // ISO
};
