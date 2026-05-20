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
  parserResult?: VoiceCampaignProposal;
}) {
  const project = opts.ownerFounderId
    ? { id: 'proj-1', name: 'Acme', founderId: opts.ownerFounderId }
    : null;
  const findProject = jest.fn().mockResolvedValue(project);
  const findManyAudiences = jest.fn().mockResolvedValue(opts.audiences ?? []);
  const parse = jest.fn().mockResolvedValue(opts.parserResult ?? validProposal());
  const prisma = {
    project: { findUnique: findProject },
    audience: { findMany: findManyAudiences },
  } as never;
  const parser = { parse } as never;
  return { prisma, parser, findProject, findManyAudiences, parse };
}

describe('VoiceCampaignController.parse', () => {
  const PROJECT_ID = '11111111-1111-1111-1111-111111111111';

  it('returns the parser proposal on the happy path', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, parse } = makeDeps({
      ownerFounderId: 'owner',
      audiences: [
        { id: 'aud-1', name: 'Dormant Trial Users', predicateJson: { event: 'trial_signup' } },
      ],
    });
    const controller = new VoiceCampaignController(prisma, parser);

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
    const { prisma, parser, parse } = makeDeps({ ownerFounderId: 'owner' });
    const controller = new VoiceCampaignController(prisma, parser);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Hello there assistant.' });

    const callArgs = parse.mock.calls[0] as [string, { projectName: string; projectId: string }];
    expect(callArgs[1].projectName).toBe('Acme');
    expect(callArgs[1].projectId).toBe(PROJECT_ID);
  });

  it('serialises predicateJson into a compact string for the parser', async () => {
    const founder = makeFounder('owner');
    const predicate = { and: [{ field: 'event', op: 'eq', value: 'trial_signup' }] };
    const { prisma, parser, parse } = makeDeps({
      ownerFounderId: 'owner',
      audiences: [{ id: 'aud-1', name: 'Trials', predicateJson: predicate }],
    });
    const controller = new VoiceCampaignController(prisma, parser);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Re-engage trials' });

    const callArgs = parse.mock.calls[0] as [
      string,
      { existingAudiences: Array<{ filterExpression: string }> },
    ];
    expect(callArgs[1].existingAudiences[0]?.filterExpression).toBe(JSON.stringify(predicate));
  });

  it('throws ForbiddenException when the project does not exist', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser } = makeDeps({});
    const controller = new VoiceCampaignController(prisma, parser);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('throws ForbiddenException when the founder does not own the project', async () => {
    const founder = makeFounder('intruder');
    const { prisma, parser } = makeDeps({ ownerFounderId: 'someone-else' });
    const controller = new VoiceCampaignController(prisma, parser);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
  });

  it('does not invoke the parser when ownership check fails', async () => {
    const founder = makeFounder('intruder');
    const { prisma, parser, parse } = makeDeps({ ownerFounderId: 'someone-else' });
    const controller = new VoiceCampaignController(prisma, parser);

    await expect(controller.parse(founder, PROJECT_ID, { transcript: 'whatever' })).rejects.toThrow(
      ForbiddenException,
    );
    expect(parse).not.toHaveBeenCalled();
  });

  it('handles a project with zero audiences (existingAudiences = [])', async () => {
    const founder = makeFounder('owner');
    const { prisma, parser, parse } = makeDeps({ ownerFounderId: 'owner', audiences: [] });
    const controller = new VoiceCampaignController(prisma, parser);

    await controller.parse(founder, PROJECT_ID, { transcript: 'Send to trial users.' });

    const callArgs = parse.mock.calls[0] as [string, { existingAudiences: unknown[] }];
    expect(callArgs[1].existingAudiences).toEqual([]);
  });
});
