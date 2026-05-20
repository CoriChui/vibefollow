/**
 * Unit tests for VoiceCampaignController. The parser itself is
 * unit-tested in voice-campaign-parser.service.spec.ts; this suite
 * focuses on the controller's responsibility: ownership check,
 * audience hydration, parser invocation, response shape.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { ForbiddenException } from '@nestjs/common';
import { VoiceCampaignController } from './voice-campaign.controller.js';
import type { VoiceCampaignProposal } from './voice-campaign-parser.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

function makeFounder(id = 'founder-1'): FounderWithoutPassword {
  return {
    id,
    email: 'f@example.com',
    googleSub: null,
    name: 'F',
    avatarUrl: null,
    status: 'active',
    lastLoginAt: null,
    plan: 'trial',
    planExpiresAt: null,
    planAnniversary: null,
    stripeCustomerId: null,
    chatFirstUiMode: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function validProposal(): VoiceCampaignProposal {
  return {
    audience: {
      matchExisting: { audienceId: 'aud-1', name: 'Dormant Trial Users' },
      estimatedSize: 47,
    },
    sequence: {
      name: 'Re-engagement',
      steps: [{ stepNumber: 1, delayHours: 0, subject: 'We miss you', body: 'Come back?' }],
    },
    oneShotInferred: true,
    confidence: 0.87,
    reasoning: 'Matched Dormant Trial Users by name; one-shot inferred from "send" verb.',
  };
}

function makeDeps(opts: {
  ownerFounderId?: string;
  audiences?: Array<{ id: string; name: string; predicateJson: unknown }>;
  audienceForFire?: { id: string; name: string } | null;
  parserResult?: VoiceCampaignProposal;
  createdSequenceId?: string;
  /** Result returned by VoiceCampaignEvaluator.fireNow. */
  fireResult?: {
    draftsCreated: number;
    firstSendEarliest: Date;
    sequenceStatus: 'archived' | 'errored';
  };
  /** When set, fireNow throws — exercises the controller's error branch. */
  fireThrows?: boolean;
}) {
  const project = opts.ownerFounderId
    ? { id: 'proj-1', name: 'Acme', founderId: opts.ownerFounderId }
    : null;
  const findProject = jest.fn().mockResolvedValue(project);
  const findManyAudiences = jest.fn().mockResolvedValue(opts.audiences ?? []);
  const findFirstAudience = jest.fn().mockResolvedValue(opts.audienceForFire ?? null);
  const sequenceCreate = jest.fn().mockResolvedValue({ id: opts.createdSequenceId ?? 'seq-new-1' });
  const sequenceStepCreateMany = jest.fn().mockResolvedValue({ count: 0 });
  const $transaction = jest.fn().mockImplementation((cb: (tx: unknown) => unknown) =>
    cb({
      sequence: { create: sequenceCreate },
      sequenceStep: { createMany: sequenceStepCreateMany },
    }),
  );
  const parse = jest.fn().mockResolvedValue(opts.parserResult ?? validProposal());
  const fireNow = jest.fn();
  if (opts.fireThrows) {
    fireNow.mockRejectedValue(new Error('eval-fail'));
  } else {
    fireNow.mockResolvedValue(
      opts.fireResult ?? {
        draftsCreated: 3,
        firstSendEarliest: new Date('2026-05-22T00:00:00Z'),
        sequenceStatus: 'archived',
      },
    );
  }
  const prisma = {
    project: { findUnique: findProject },
    audience: { findMany: findManyAudiences, findFirst: findFirstAudience },
    $transaction,
  } as never;
  const parser = { parse } as never;
  const evaluator = { fireNow } as never;
  return {
    prisma,
    parser,
    evaluator,
    findProject,
    findManyAudiences,
    findFirstAudience,
    sequenceCreate,
    sequenceStepCreateMany,
    $transaction,
    parse,
    fireNow,
  };
}

describe('VoiceCampaignController.parse', () => {
  const PROJECT_ID = '11111111-1111-1111-1111-111111111111';

  it('returns the parser proposal on the happy path', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, parse } = makeDeps({
      ownerFounderId: 'owner',
      audiences: [
        { id: 'aud-1', name: 'Dormant Trial Users', predicateJson: { event: 'trial_signup' } },
      ],
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.parse(founder, PROJECT_ID, {
      transcript: 'Send a re-engagement to dormant trial users.',
    });

    expect(result.data.audience.matchExisting?.audienceId).toBe('aud-1');
    expect(parse).toHaveBeenCalledTimes(1);
    const callArgs = parse.mock.calls[0] as [
      string,
      { existingAudiences: Array<{ name: string }> },
    ];
    expect(callArgs[0]).toContain('Send a re-engagement');
    expect(callArgs[1].existingAudiences[0]?.name).toBe('Dormant Trial Users');
  });

  it('forwards the project name to the parser so the system prompt is project-scoped', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, parse } = makeDeps({ ownerFounderId: 'owner' });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Hello there assistant.' });

    const callArgs = parse.mock.calls[0] as [string, { projectName: string; projectId: string }];
    expect(callArgs[1].projectName).toBe('Acme');
    expect(callArgs[1].projectId).toBe(PROJECT_ID);
  });

  it('serialises predicateJson into a compact string for the parser', async () => {
    const founder = makeFounder('owner');
    const predicate = { and: [{ field: 'event', op: 'eq', value: 'trial_signup' }] };
    const { prisma, parser, evaluator, parse } = makeDeps({
      ownerFounderId: 'owner',
      audiences: [{ id: 'aud-1', name: 'Trials', predicateJson: predicate }],
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Re-engage trials' });

    const callArgs = parse.mock.calls[0] as [
      string,
      { existingAudiences: Array<{ filterExpression: string }> },
    ];
    expect(callArgs[1].existingAudiences[0]?.filterExpression).toBe(JSON.stringify(predicate));
  });

  it('throws ForbiddenException when the project does not exist', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({});
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws ForbiddenException when the founder does not own the project', async () => {
    const founder = makeFounder('intruder');
    const { prisma, parser, evaluator } = makeDeps({ ownerFounderId: 'someone-else' });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('does not invoke the parser when ownership check fails', async () => {
    const founder = makeFounder('intruder');
    const { prisma, parser, evaluator, parse } = makeDeps({ ownerFounderId: 'someone-else' });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(parse).not.toHaveBeenCalled();
  });

  it('handles a project with zero audiences (existingAudiences = [])', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, parse } = makeDeps({
      ownerFounderId: 'owner',
      audiences: [],
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Send to trial users.' });

    const callArgs = parse.mock.calls[0] as [string, { existingAudiences: unknown[] }];
    expect(callArgs[1].existingAudiences).toEqual([]);
  });
});

// ── fire endpoint ────────────────────────────────────────────────────────────

import { BadRequestException, UnprocessableEntityException } from '@nestjs/common';
import type { FireVoiceCampaignDto } from './voice-campaign.controller.js';

const PROJECT_ID = '11111111-1111-1111-1111-111111111111';
const AUDIENCE_ID = '22222222-2222-2222-2222-222222222222';

function validFirePayload(overrides: Partial<FireVoiceCampaignDto> = {}): FireVoiceCampaignDto {
  return {
    sequenceName: 'Re-engagement (voice)',
    audience: { audienceId: AUDIENCE_ID },
    steps: [
      { stepNumber: 1, delayHours: 0, subject: 'We miss you', body: 'Hey — come back?' },
      { stepNumber: 2, delayHours: 72, subject: '50% off', body: 'A small nudge.' },
    ],
    oneShot: true,
    transcript: 'Send a two-step re-engagement to dormant trial users.',
    reasoning: 'Matched Dormant Trial Users; one-shot inferred from "send" verb.',
    confidencePercent: 87,
    ...overrides,
  };
}

describe('VoiceCampaignController.fire', () => {
  it('creates the Sequence + steps in a single transaction on the happy path', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, sequenceCreate, sequenceStepCreateMany, $transaction } =
      makeDeps({
        ownerFounderId: 'owner',
        audienceForFire: { id: AUDIENCE_ID, name: 'Dormant Trial Users' },
        createdSequenceId: 'seq-99',
      });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.fire(founder, PROJECT_ID, validFirePayload());

    expect(result.data.sequenceId).toBe('seq-99');
    expect(result.data.audienceId).toBe(AUDIENCE_ID);
    // oneShot=true → evaluator fires inline → status='fired'
    expect(result.data.status).toBe('fired');
    expect(result.data.draftsCreated).toBe(3);
    expect($transaction).toHaveBeenCalledTimes(1);

    const seqArgs = sequenceCreate.mock.calls[0] as [{ data: Record<string, unknown> }];
    expect(seqArgs[0].data.name).toBe('Re-engagement (voice)');
    expect(seqArgs[0].data.oneShot).toBe(true);
    expect(seqArgs[0].data.audienceId).toBe(AUDIENCE_ID);
    expect(seqArgs[0].data.status).toBe('draft');
    // voiceMetadata captures audit
    const meta = seqArgs[0].data.voiceMetadata as {
      transcript: string;
      reasoning: string;
      confidence: number;
    };
    expect(meta.transcript).toContain('Send a two-step re-engagement');
    expect(meta.confidence).toBeCloseTo(0.87);

    // Steps persisted contiguously with inline subject/body
    const stepArgs = sequenceStepCreateMany.mock.calls[0] as [
      { data: Array<{ position: number; subject: string; templateId: string | null }> },
    ];
    expect(stepArgs[0].data).toHaveLength(2);
    expect(stepArgs[0].data[0].position).toBe(1);
    expect(stepArgs[0].data[0].subject).toBe('We miss you');
    expect(stepArgs[0].data[0].templateId).toBeNull();
    expect(stepArgs[0].data[1].position).toBe(2);
  });

  it('rejects newCriteria with 422 — v1 only supports matchExisting', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(
      controller.fire(founder, PROJECT_ID, validFirePayload({ audience: {} })),
    ).rejects.toThrow(UnprocessableEntityException);
  });

  it('rejects audiences that do not belong to the project', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: null, // findFirst returns null when audience id is not in this project
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(controller.fire(founder, PROJECT_ID, validFirePayload())).rejects.toThrow(
      BadRequestException,
    );
  });

  it('rejects non-contiguous step numbers', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(
      controller.fire(
        founder,
        PROJECT_ID,
        validFirePayload({
          steps: [
            { stepNumber: 1, delayHours: 0, subject: 'A', body: 'a' },
            { stepNumber: 3, delayHours: 48, subject: 'C', body: 'c' },
          ],
        }),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('rejects when the first step has non-zero delay', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(
      controller.fire(
        founder,
        PROJECT_ID,
        validFirePayload({
          steps: [{ stepNumber: 1, delayHours: 24, subject: 'late', body: 'late body' }],
        }),
      ),
    ).rejects.toThrow(BadRequestException);
  });

  it('returns 403 when the founder does not own the project', async () => {
    const founder = makeFounder('intruder');
    const { prisma, parser, evaluator } = makeDeps({ ownerFounderId: 'owner' });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await expect(controller.fire(founder, PROJECT_ID, validFirePayload())).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('wraps body text in a paragraph for the bodyHtml column', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, sequenceStepCreateMany } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    await controller.fire(
      founder,
      PROJECT_ID,
      validFirePayload({
        steps: [
          {
            stepNumber: 1,
            delayHours: 0,
            subject: 'Hi',
            body: 'First paragraph.\n\nSecond paragraph.',
          },
        ],
      }),
    );

    const stepArgs = sequenceStepCreateMany.mock.calls[0] as [
      { data: Array<{ bodyHtml: string }> },
    ];
    expect(stepArgs[0].data[0].bodyHtml).toContain(
      '<p>First paragraph.</p><p>Second paragraph.</p>',
    );
  });

  it('does not fire the evaluator when oneShot=false', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator, fireNow } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.fire(founder, PROJECT_ID, validFirePayload({ oneShot: false }));

    expect(fireNow).not.toHaveBeenCalled();
    expect(result.data.status).toBe('created');
    expect(result.data.draftsCreated).toBe(0);
    expect(result.data.firstSendEarliest).toBeNull();
    expect(result.data.note.toLowerCase()).toContain('recurring sequence');
  });

  it('fires the evaluator when oneShot=true and returns a fired response', async () => {
    const founder = makeFounder('owner');
    const fired = {
      draftsCreated: 47,
      firstSendEarliest: new Date('2026-05-22T15:00:00Z'),
      sequenceStatus: 'archived' as const,
    };
    const { prisma, parser, evaluator, fireNow } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
      fireResult: fired,
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.fire(founder, PROJECT_ID, validFirePayload({ oneShot: true }));

    expect(fireNow).toHaveBeenCalledTimes(1);
    expect(result.data.status).toBe('fired');
    expect(result.data.draftsCreated).toBe(47);
    expect(result.data.firstSendEarliest).toBe('2026-05-22T15:00:00.000Z');
  });

  it('falls back to status=created when the evaluator throws', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
      fireThrows: true,
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.fire(founder, PROJECT_ID, validFirePayload({ oneShot: true }));

    expect(result.data.status).toBe('created');
    expect(result.data.draftsCreated).toBe(0);
    expect(result.data.note.toLowerCase()).toContain('initial fire failed');
  });

  it('returns note when oneShot=true but no users matched the audience', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, evaluator } = makeDeps({
      ownerFounderId: 'owner',
      audienceForFire: { id: AUDIENCE_ID, name: 'Trials' },
      fireResult: {
        draftsCreated: 0,
        firstSendEarliest: new Date(),
        sequenceStatus: 'archived',
      },
    });
    const controller = new VoiceCampaignController(prisma, parser, evaluator);

    const result = await controller.fire(founder, PROJECT_ID, validFirePayload({ oneShot: true }));

    expect(result.data.status).toBe('fired');
    expect(result.data.draftsCreated).toBe(0);
    expect(result.data.note.toLowerCase()).toContain('no users matched');
  });
});
