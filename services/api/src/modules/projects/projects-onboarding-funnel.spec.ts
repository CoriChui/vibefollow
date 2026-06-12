/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return */
import { ProjectsService } from './projects.service';
import { PrismaService } from '../../database/prisma.service';
import { MetaConversionsService } from '../meta/meta-conversions.service';

const FOUNDER = 'founder-1';
const PROJECT = 'project-1';

/** Drain the fire-and-forget funnel emission queued inside advanceOnboarding. */
const flush = () => new Promise((r) => setImmediate(r));

function setup(beforeStep: number) {
  const prisma = {
    project: {
      update: jest
        .fn()
        .mockImplementation(({ data }: any) =>
          Promise.resolve({ id: PROJECT, onboardingCompletedStep: data.onboardingCompletedStep }),
        ),
    },
    founder: {
      findUnique: jest.fn().mockResolvedValue({ email: 'f@x.com' }),
    },
  } as unknown as PrismaService;

  const meta = {
    sendCustomEvent: jest.fn().mockResolvedValue('evt'),
  } as unknown as MetaConversionsService;

  const svc = new ProjectsService(prisma, meta);
  // Spy getOwned so we control the "before" onboarding step without a real DB.
  jest
    .spyOn(svc, 'getOwned')
    .mockResolvedValue({ id: PROJECT, onboardingCompletedStep: beforeStep } as any);

  return { svc, meta };
}

const eventNames = (meta: MetaConversionsService) =>
  (meta.sendCustomEvent as jest.Mock).mock.calls.map((c) => c[0]);

describe('ProjectsService.advanceOnboarding funnel events', () => {
  it('fires OnboardingStart (only) on the first advance 0 → 1', async () => {
    const { svc, meta } = setup(0);
    await svc.advanceOnboarding(FOUNDER, PROJECT, 1);
    await flush();
    expect(eventNames(meta)).toEqual(['OnboardingStart']);
    expect((meta.sendCustomEvent as jest.Mock).mock.calls[0][1].metaEventId).toBe(
      `${FOUNDER}:onboarding_start`,
    );
  });

  it('fires CompleteOnboarding (only) when crossing into ≥2 from step 1', async () => {
    const { svc, meta } = setup(1);
    await svc.advanceOnboarding(FOUNDER, PROJECT, 2);
    await flush();
    expect(eventNames(meta)).toEqual(['CompleteOnboarding']);
    expect((meta.sendCustomEvent as jest.Mock).mock.calls[0][1].metaEventId).toBe(
      `${FOUNDER}:onboarding_complete`,
    );
  });

  it('fires BOTH when a single advance goes 0 → 3', async () => {
    const { svc, meta } = setup(0);
    await svc.advanceOnboarding(FOUNDER, PROJECT, 3);
    await flush();
    expect(eventNames(meta).sort()).toEqual(['CompleteOnboarding', 'OnboardingStart']);
  });

  it('fires NEITHER when advancing within the completed range (2 → 3)', async () => {
    const { svc, meta } = setup(2);
    await svc.advanceOnboarding(FOUNDER, PROJECT, 3);
    await flush();
    expect(meta.sendCustomEvent).not.toHaveBeenCalled();
  });

  it('fires nothing on an idempotent no-op (before ≥ toStep)', async () => {
    const { svc, meta } = setup(3);
    await svc.advanceOnboarding(FOUNDER, PROJECT, 2);
    await flush();
    expect(meta.sendCustomEvent).not.toHaveBeenCalled();
  });
});
