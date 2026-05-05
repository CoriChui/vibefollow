/**
 * DeliverabilityThresholdService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ProjectStatus, SuppressionStatus } from '@prisma/client';
import { DeliverabilityThresholdService } from './deliverability-threshold.service.js';
import { PrismaService } from '../../../database/prisma.service.js';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';

const ENV_DEFAULTS: Record<string, number> = {
  DELIVERABILITY_WINDOW_HOURS: 24,
  DELIVERABILITY_MIN_VOLUME_FOR_PAUSE: 20,
  BOUNCE_RATE_PAUSE_THRESHOLD: 0.05,
  SPAM_RATE_PAUSE_THRESHOLD: 0.001,
};

function makeConfig(overrides: Record<string, number> = {}) {
  const merged = { ...ENV_DEFAULTS, ...overrides };
  return {
    get: jest.fn(<T>(key: string, fallback: T) => (merged[key] ?? fallback) as T),
  };
}

function makePrisma(overrides: {
  status?: ProjectStatus;
  sentCount?: number;
  bounceCount?: number;
  complaintCount?: number;
}) {
  return {
    project: {
      findUnique: jest.fn().mockResolvedValue({
        id: PROJECT_ID,
        status: overrides.status ?? ProjectStatus.active,
      }),
      update: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      count: jest.fn().mockResolvedValue(overrides.sentCount ?? 0),
    },
    suppression: {
      count: jest
        .fn()
        .mockImplementation(({ where }: { where: { status: SuppressionStatus } }) =>
          Promise.resolve(
            where.status === SuppressionStatus.hard_bounce
              ? (overrides.bounceCount ?? 0)
              : (overrides.complaintCount ?? 0),
          ),
        ),
    },
  };
}

async function build(
  prismaMock: ReturnType<typeof makePrisma>,
  configMock: ReturnType<typeof makeConfig> = makeConfig(),
) {
  const module: TestingModule = await Test.createTestingModule({
    providers: [
      DeliverabilityThresholdService,
      { provide: PrismaService, useValue: prismaMock },
      { provide: ConfigService, useValue: configMock },
    ],
  }).compile();
  return module.get(DeliverabilityThresholdService);
}

describe('DeliverabilityThresholdService.maybeAutoPause', () => {
  it('flips an active project to paused_bounce when bounce rate is above threshold and volume is met', async () => {
    const prisma = makePrisma({ sentCount: 100, bounceCount: 10, complaintCount: 0 });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.hard_bounce);

    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: PROJECT_ID },
      data: { status: ProjectStatus.paused_bounce },
    });
  });

  it('flips to paused_spam when spam rate is above threshold (regardless of bounce rate)', async () => {
    // 100 sends, 1 complaint -> 1% spam (above 0.1% default).
    const prisma = makePrisma({ sentCount: 100, bounceCount: 0, complaintCount: 1 });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.complaint);

    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: PROJECT_ID },
      data: { status: ProjectStatus.paused_spam },
    });
  });

  it('prefers spam over bounce when both thresholds are crossed', async () => {
    const prisma = makePrisma({ sentCount: 100, bounceCount: 10, complaintCount: 1 });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.hard_bounce);

    expect(prisma.project.update).toHaveBeenCalledWith({
      where: { id: PROJECT_ID },
      data: { status: ProjectStatus.paused_spam },
    });
  });

  it('does NOT pause when volume is below the floor (1 of 1 ≠ 100% bounce rate by policy)', async () => {
    // 1 sent, 1 bounced — would be 100% rate, but volume guard blocks.
    const prisma = makePrisma({ sentCount: 1, bounceCount: 1, complaintCount: 0 });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.hard_bounce);

    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('does NOT pause an already-paused project', async () => {
    const prisma = makePrisma({
      status: ProjectStatus.paused_manual,
      sentCount: 100,
      bounceCount: 50,
      complaintCount: 0,
    });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.hard_bounce);

    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('does NOT pause when rates are below threshold despite volume', async () => {
    // 100 sent, 4 bounces -> 4% (below 5% default).
    const prisma = makePrisma({ sentCount: 100, bounceCount: 4, complaintCount: 0 });
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.hard_bounce);

    expect(prisma.project.update).not.toHaveBeenCalled();
  });

  it('is a no-op for non-deliverability suppression statuses', async () => {
    const prisma = makePrisma({});
    const service = await build(prisma);

    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.unsubscribe);
    await service.maybeAutoPause(PROJECT_ID, SuppressionStatus.manual);

    expect(prisma.project.findUnique).not.toHaveBeenCalled();
    expect(prisma.project.update).not.toHaveBeenCalled();
  });
});
