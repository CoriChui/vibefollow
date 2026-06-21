/**
 * SendOrchestrator unit tests.
 *
 * All external dependencies are mocked. Tests assert the orchestrator's
 * control-flow without touching the database or network.
 *
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { DraftStatus } from '@prisma/client';
import { SendOrchestrator } from './send-orchestrator.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { SuppressionService } from './suppression/suppression.service.js';
import { EmailRendererService, EmailRendererError } from './email-renderer.service.js';
import { EMAIL_SENDER } from './email-sender.port.js';
import { EmailSendLogRepository } from './hallucination-log/email-send-log.repository.js';
import { EmailDomainService } from '../email-domains/email-domain.service.js';
import { ConfigService } from '@nestjs/config';
import { TemplateRendererService } from '../templates/template-renderer.service.js';
import { UnsubscribeTokenService } from './unsubscribe/unsubscribe-token.service.js';
import { TemplateCompileError } from '../templates/template-compile-error.js';
import {
  PostmarkAuthError,
  PostmarkClientError,
  PostmarkInactiveRecipientError,
  PostmarkNetworkError,
} from '../email-domains/clients/postmark-error.js';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeDraft(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: 'draft-uuid-1',
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: DraftStatus.pending,
    subject: 'Hello',
    bodyHtml: '<p>Hi</p>',
    bodyText: 'Hi',
    reasoning: 'User signed up',
    confidence: 0.9,
    deadlineAt: new Date('2024-06-15T14:00:00Z'),
    sentAt: null,
    skippedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    trackedUser: {
      id: 'tu-uuid-1',
      email: 'user@example.com',
      projectId: 'project-uuid-1',
      externalUserId: 'ext-1',
      timezone: 'UTC',
      traits: {},
      lifecycleStage: 'signed_up',
      engagementScore: 50,
      manuallyDisabled: false,
      createdAt: new Date(),
      updatedAt: new Date(),
      lastEventAt: null,
    },
    project: {
      id: 'project-uuid-1',
      founderId: 'founder-uuid-1',
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active',
      createdAt: new Date(),
      updatedAt: new Date(),
      setting: null,
    },
    ...overrides,
  };
}

function makeRenderedMessage() {
  return {
    message: {
      to: 'user@example.com',
      from: 'hello@acme.io',
      subject: 'Hello',
      html: '<p>Hi</p><p>Unsubscribe</p>',
      text: 'Hi\n\n--\nUnsubscribe: http://example.com/unsub\n',
      headers: {
        'List-Unsubscribe': '<http://example.com/unsub>',
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
      metadata: { projectId: 'project-uuid-1' },
    },
    hallucinationContext: {
      prompt: { messages: [] },
      retrievedChunks: [],
      llmReasoning: 'User signed up',
      confidenceScore: 0.9,
    },
  };
}

function makeLogRow(draftId = 'draft-uuid-1') {
  return {
    id: 'log-uuid-1',
    draftId,
    projectId: 'project-uuid-1',
    trackedUserId: 'tu-uuid-1',
    toEmail: 'user@example.com',
    status: 'sent',
    prompt: {},
    retrievedChunks: [],
    llmReasoning: '',
    confidenceScore: 0.9,
    providerMessageId: null,
    sentAt: new Date(),
    createdAt: new Date(),
  };
}

function makeVerifiedDomain() {
  return {
    id: 'domain-uuid-1',
    projectId: 'project-uuid-1',
    name: 'acme.io',
    postmarkDomainId: '123',
    dkimHost: 'pm._domainkey.acme.io',
    dkimTextValue: 'v=DKIM1;...',
    returnPathCnameValue: 'pm-bounces.acme.io',
    dkimVerified: true,
    dkimVerifiedAt: new Date(),
    transientSendActive: false,
    postmarkSignatureId: null,
    signaturePendingDelete: false,
    status: 'verified',
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Mock factories
// ---------------------------------------------------------------------------

function makePrismaMock() {
  const txFn = jest.fn().mockImplementation(async (cb: (tx: unknown) => Promise<unknown>) => {
    return cb(txClient);
  });

  const txClient = {
    draft: {
      update: jest.fn().mockResolvedValue({}),
    },
    emailSendLog: {
      delete: jest.fn().mockResolvedValue({}),
    },
  };

  return {
    draft: {
      findUnique: jest.fn(),
      update: jest.fn().mockResolvedValue({}),
    },
    project: {
      findUniqueOrThrow: jest.fn().mockResolvedValue({ name: 'Test Project' }),
    },
    setting: {
      findUnique: jest.fn().mockResolvedValue({ fromLocalPart: 'hello' }),
    },
    cohortDraft: {
      findUnique: jest.fn().mockResolvedValue(null),
    },
    emailSendLog: {
      findUnique: jest.fn(),
      delete: jest.fn().mockResolvedValue({}),
    },
    $transaction: txFn,
    _txClient: txClient,
  };
}

function makeSuppressionMock() {
  return { isSuppressed: jest.fn().mockResolvedValue(false) };
}

function makeRendererMock() {
  return { render: jest.fn().mockReturnValue(makeRenderedMessage()) };
}

function makeLogRepoMock() {
  return {
    createWithinTransaction: jest.fn().mockResolvedValue(makeLogRow()),
    deleteById: jest.fn().mockResolvedValue(undefined),
    findByDraftId: jest.fn().mockResolvedValue(null),
    updateProviderMessageId: jest.fn().mockResolvedValue(undefined),
  };
}

function makeSenderMock() {
  return { send: jest.fn().mockResolvedValue({ messageId: 'msg-id-from-provider' }) };
}

function makeEmailDomainServiceMock() {
  return {
    getDomainForProject: jest.fn().mockResolvedValue(makeVerifiedDomain()),
  };
}

function makeConfigServiceMock() {
  return {
    get: jest.fn().mockReturnValue('send.vibefollow.com'),
  };
}

function makeTemplateRendererMock() {
  // Default: compileDraft returns null (flag off / no default template).
  return { compileDraft: jest.fn().mockResolvedValue(null) };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('SendOrchestrator', () => {
  let orchestrator: SendOrchestrator;
  let prisma: ReturnType<typeof makePrismaMock>;
  let suppression: ReturnType<typeof makeSuppressionMock>;
  let renderer: ReturnType<typeof makeRendererMock>;
  let logRepo: ReturnType<typeof makeLogRepoMock>;
  let sender: ReturnType<typeof makeSenderMock>;
  let emailDomainService: ReturnType<typeof makeEmailDomainServiceMock>;
  let configService: ReturnType<typeof makeConfigServiceMock>;
  let templateRenderer: ReturnType<typeof makeTemplateRendererMock>;

  beforeEach(async () => {
    prisma = makePrismaMock();
    suppression = makeSuppressionMock();
    renderer = makeRendererMock();
    logRepo = makeLogRepoMock();
    sender = makeSenderMock();
    emailDomainService = makeEmailDomainServiceMock();
    configService = makeConfigServiceMock();
    templateRenderer = makeTemplateRendererMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SendOrchestrator,
        { provide: PrismaService, useValue: prisma },
        { provide: SuppressionService, useValue: suppression },
        { provide: EmailRendererService, useValue: renderer },
        { provide: EmailSendLogRepository, useValue: logRepo },
        { provide: EmailDomainService, useValue: emailDomainService },
        { provide: ConfigService, useValue: configService },
        { provide: EMAIL_SENDER, useValue: sender },
        { provide: TemplateRendererService, useValue: templateRenderer },
        {
          provide: UnsubscribeTokenService,
          useValue: {
            buildUnsubscribeUrl: jest.fn().mockReturnValue('https://example.com/unsub/abc'),
          },
        },
      ],
    }).compile();

    orchestrator = module.get<SendOrchestrator>(SendOrchestrator);
  });

  // ── Case 1: Suppressed recipient ───────────────────────────────────────────

  describe('suppressed recipient', () => {
    it('skips the draft and never calls EmailSender or EmailSendLogRepository', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      suppression.isSuppressed.mockResolvedValue(true);

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: true, reason: 'suppression' });
      expect(sender.send).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 2: Happy path ─────────────────────────────────────────────────────

  describe('happy path', () => {
    it('opens tx, creates EmailSendLog, updates draft, then calls EmailSender', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      const callOrder: string[] = [];
      logRepo.createWithinTransaction.mockImplementation(() => {
        callOrder.push('createLog');
        return Promise.resolve(makeLogRow());
      });
      prisma._txClient.draft.update.mockImplementation(() => {
        callOrder.push('updateDraft');
        return Promise.resolve({});
      });
      sender.send.mockImplementation(() => {
        callOrder.push('send');
        return Promise.resolve({ messageId: 'msg-abc' });
      });

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: false, messageId: 'msg-abc' });
      // Log must be created before draft update, and send must happen after tx.
      expect(callOrder.indexOf('createLog')).toBeLessThan(callOrder.indexOf('updateDraft'));
      expect(callOrder.indexOf('updateDraft')).toBeLessThan(callOrder.indexOf('send'));
      // providerMessageId must be persisted after a successful send.
      expect(logRepo.updateProviderMessageId).toHaveBeenCalledWith('log-uuid-1', 'msg-abc');
    });
  });

  // ── Case 3: Sender failure → selective compensation ──────────────────────

  describe('sender failure', () => {
    it('runs compensation on a definite Postmark rejection (4xx)', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      logRepo.createWithinTransaction.mockResolvedValue(makeLogRow());
      sender.send.mockRejectedValue(
        new PostmarkClientError('Validation error: from address invalid', 422, 300),
      );

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow('Validation error');

      // Compensation: $transaction called twice (commit + rollback).
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });

    it('does NOT compensate on an ambiguous network failure (no rollback — duplicate-prevention)', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      logRepo.createWithinTransaction.mockResolvedValue(makeLogRow());
      sender.send.mockRejectedValue(
        new PostmarkNetworkError('socket hang up', new Error('ECONNRESET')),
      );

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow('socket hang up');

      // Only the commit tx ran — no compensation rollback. The EmailSendLog
      // remains so the deadline scheduler does not re-send the same draft.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('treats unknown error classes as ambiguous (no compensation)', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      logRepo.createWithinTransaction.mockResolvedValue(makeLogRow());
      sender.send.mockRejectedValue(new Error('SMTP connection refused (unknown layer)'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(
        'SMTP connection refused',
      );

      // Conservative default: don't compensate on errors we can't classify.
      // A duplicate send is worse than a missed retry; reconciliation owns
      // recovery.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });
  });

  // ── Case 4: Renderer failure ───────────────────────────────────────────────

  describe('renderer failure', () => {
    it('throws before opening any tx; no EmailSendLogRepository calls', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      renderer.render.mockImplementation(() => {
        throw new EmailRendererError('buildUnsubscribeUrl returned empty URL');
      });

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(EmailRendererError);

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
      expect(sender.send).not.toHaveBeenCalled();
    });
  });

  // ── Case 5: Idempotency ────────────────────────────────────────────────────

  describe('idempotency', () => {
    it('returns already_sent without calling EmailSender if log exists and draft is terminal', async () => {
      logRepo.findByDraftId.mockResolvedValueOnce(makeLogRow());
      prisma.draft.findUnique.mockResolvedValueOnce({
        status: DraftStatus.auto_sent,
      });

      const result = await orchestrator.sendDraft('draft-uuid-1');

      expect(result).toEqual({ skipped: true, reason: 'already_sent' });
      expect(sender.send).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 6: From address — verified domain ────────────────────────────────

  describe('from address resolution', () => {
    it('passes fromAddress=hello@<domain.name> to renderer when dkimVerified=true', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      emailDomainService.getDomainForProject.mockResolvedValueOnce(makeVerifiedDomain());

      await orchestrator.sendDraft('draft-uuid-1');

      expect(renderer.render).toHaveBeenCalledWith(
        expect.objectContaining({ fromAddress: 'hello@acme.io' }),
      );
    });

    it('passes fromAddress=hello@<parent> on the trial parent when dkimVerified=false', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      emailDomainService.getDomainForProject.mockResolvedValueOnce({
        ...makeVerifiedDomain(),
        dkimVerified: false,
        transientSendActive: true,
        status: 'pending_dns',
      });
      configService.get.mockReturnValue('send.aifollowups.kaonstudio.uk');

      await orchestrator.sendDraft('draft-uuid-1');

      // Plus-addressing was dropped — the trial parent gets the bare local-part
      // since the project_id metadata header already provides tenant attribution.
      expect(renderer.render).toHaveBeenCalledWith(
        expect.objectContaining({
          fromAddress: 'hello@send.aifollowups.kaonstudio.uk',
        }),
      );
    });
  });

  // ── Case 7: TemplateRenderer — flag off (returns null) → legacy path ──────

  describe('template renderer integration — flag off', () => {
    it('passes undefined compiledHtml/compiledText to renderer when templateRenderer returns null', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      templateRenderer.compileDraft.mockResolvedValueOnce(null);

      await orchestrator.sendDraft('draft-uuid-1');

      // renderer.render should have been called without compiledHtml/compiledText set.
      expect(renderer.render).toHaveBeenCalledWith(
        expect.objectContaining({
          compiledHtml: undefined,
          compiledText: undefined,
        }),
      );
    });
  });

  // ── Case 8: TemplateRenderer — flag on (returns compiled) → compiled path ──

  describe('template renderer integration — compiled output', () => {
    it('passes compiledHtml and compiledText to renderer when templateRenderer returns content', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      templateRenderer.compileDraft.mockResolvedValueOnce({
        html: '<html>compiled</html>',
        text: 'compiled plain text',
      });

      await orchestrator.sendDraft('draft-uuid-1');

      expect(renderer.render).toHaveBeenCalledWith(
        expect.objectContaining({
          compiledHtml: '<html>compiled</html>',
          compiledText: 'compiled plain text',
        }),
      );
    });
  });

  // ── Case 9: TemplateRenderer throws TemplateCompileError → surfaced before tx ──

  describe('template renderer integration — TemplateCompileError', () => {
    it('throws TemplateCompileError before opening any DB transaction', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      templateRenderer.compileDraft.mockRejectedValueOnce(
        new TemplateCompileError('no_default_template', { projectId: 'project-uuid-1' }),
      );

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toMatchObject({
        code: 'no_default_template',
      });

      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('rethrows non-TemplateCompileError exceptions thrown from compileDraft', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      templateRenderer.compileDraft.mockRejectedValueOnce(new Error('boom — DB read failed'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow('boom — DB read failed');
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 10: Status / draft preconditions ────────────────────────────────

  describe('preconditions', () => {
    it('throws when the draft does not exist', async () => {
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(null);

      await expect(orchestrator.sendDraft('missing-uuid')).rejects.toThrow(/not found/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
      expect(sender.send).not.toHaveBeenCalled();
    });

    it('throws when the draft status is not sendable (e.g. skipped)', async () => {
      const draft = makeDraft({ status: DraftStatus.skipped });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(/not sendable/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 11: hallucinationContext from cohortDraft denormalisation ────────

  describe('hallucinationContext sourcing', () => {
    it('reads from CohortDraft when draft.cohortDraftId is set and no opts override', async () => {
      const draft = makeDraft({ cohortDraftId: 'cohort-uuid-1' });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce({
        prompt: { foo: 'bar' },
        retrievedChunks: [{ snippet: 'kb-1' }],
        reasoning: 'cohort reason',
        confidence: 0.77,
      });

      await orchestrator.sendDraft('draft-uuid-1');

      expect(logRepo.createWithinTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          prompt: { foo: 'bar' },
          retrievedChunks: [{ snippet: 'kb-1' }],
          llmReasoning: 'cohort reason',
          confidenceScore: 0.77,
        }),
      );
    });

    it('falls back to empty audit when cohortDraft row is missing', async () => {
      const draft = makeDraft({ cohortDraftId: 'cohort-uuid-1' });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce(null);

      await orchestrator.sendDraft('draft-uuid-1');

      expect(logRepo.createWithinTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          prompt: {},
          retrievedChunks: [],
        }),
      );
    });

    it('honours an explicit hallucinationContext over draft + cohort', async () => {
      const draft = makeDraft({ cohortDraftId: 'cohort-uuid-1' });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      await orchestrator.sendDraft('draft-uuid-1', {
        hallucinationContext: {
          prompt: { explicit: true },
          retrievedChunks: [],
          llmReasoning: 'caller override',
          confidenceScore: 0.5,
        },
      });

      expect(prisma.cohortDraft.findUnique).not.toHaveBeenCalled();
      expect(logRepo.createWithinTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          prompt: { explicit: true },
          llmReasoning: 'caller override',
        }),
      );
    });
  });

  // ── Case 11b: REQ-101 per-recipient opener audit (cohort plan §3.8) ───────
  //
  // Closes the per-recipient-opener compliance gap. The four columns
  // (opener_prompt, opener_completion, opener_confidence, merge_tag_context)
  // get populated transactionally with the status flip — sourced from the
  // Draft.openerContext JSON column set by CohortOrchestrator at
  // materialization time.

  describe('opener audit columns (REQ-101)', () => {
    it('writes all four columns when Draft.openerContext carries opener + mergeTags', async () => {
      const openerContext = {
        opener: {
          prompt: 'Lifecycle stage: signed_up\nDays since signup: 2\n…',
          completion: 'Quick note — saw you wired up the first integration yesterday.',
          confidence: 0.82,
        },
        mergeTags: {
          firstName: 'Jane',
          projectName: 'Acme',
          daysSinceSignup: 2,
          opener: 'Quick note — saw you wired up the first integration yesterday.',
        },
      };
      const draft = makeDraft({
        cohortDraftId: 'cohort-uuid-1',
        generationStrategy: 'cohort_with_opener',
        openerContext,
      });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce({
        prompt: {},
        retrievedChunks: [],
        reasoning: 'cohort reason',
        confidence: 0.9,
      });

      await orchestrator.sendDraft('draft-uuid-1');

      expect(logRepo.createWithinTransaction).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          openerPrompt: openerContext.opener.prompt,
          openerCompletion: openerContext.opener.completion,
          openerConfidence: 0.82,
          mergeTagContext: openerContext.mergeTags,
        }),
      );
    });

    it('cohort_only: opener_* columns NULL, mergeTagContext still populated', async () => {
      const openerContext = {
        opener: null,
        mergeTags: {
          firstName: 'Sam',
          projectName: 'Acme',
          daysSinceSignup: 14,
          opener: null,
        },
      };
      const draft = makeDraft({
        cohortDraftId: 'cohort-uuid-1',
        generationStrategy: 'cohort_only',
        openerContext,
      });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce({
        prompt: {},
        retrievedChunks: [],
        reasoning: 'cohort reason',
        confidence: 0.9,
      });

      await orchestrator.sendDraft('draft-uuid-1');

      const call = (
        logRepo.createWithinTransaction.mock.calls as Array<
          [
            unknown,
            {
              openerPrompt: string | null;
              openerCompletion: string | null;
              openerConfidence: number | null;
              mergeTagContext: Record<string, unknown> | null;
            },
          ]
        >
      ).at(-1);
      expect(call?.[1].openerPrompt).toBeNull();
      expect(call?.[1].openerCompletion).toBeNull();
      expect(call?.[1].openerConfidence).toBeNull();
      expect(call?.[1].mergeTagContext).toEqual(openerContext.mergeTags);
    });

    it('per-user (no openerContext): all four columns NULL', async () => {
      const draft = makeDraft({
        cohortDraftId: null,
        generationStrategy: 'per_user_sonnet',
        openerContext: null,
      });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      await orchestrator.sendDraft('draft-uuid-1');

      const call = (
        logRepo.createWithinTransaction.mock.calls as Array<
          [
            unknown,
            {
              openerPrompt: string | null;
              openerCompletion: string | null;
              openerConfidence: number | null;
              mergeTagContext: Record<string, unknown> | null;
            },
          ]
        >
      ).at(-1);
      expect(call?.[1].openerPrompt).toBeNull();
      expect(call?.[1].openerCompletion).toBeNull();
      expect(call?.[1].openerConfidence).toBeNull();
      expect(call?.[1].mergeTagContext).toBeNull();
    });

    it('tolerates a malformed openerContext (wrong shape) → all four NULL', async () => {
      // A malformed audit JSON must not break the send. The extractor returns
      // null for missing/wrong-typed fields — the send still completes; the
      // hallucination log row just carries fewer audit values.
      const draft = makeDraft({
        cohortDraftId: 'cohort-uuid-1',
        generationStrategy: 'cohort_with_opener',
        openerContext: { opener: 'not-an-object', mergeTags: 42 },
      });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce({
        prompt: {},
        retrievedChunks: [],
        reasoning: 'cohort reason',
        confidence: 0.9,
      });

      await orchestrator.sendDraft('draft-uuid-1');

      const call = (
        logRepo.createWithinTransaction.mock.calls as Array<
          [
            unknown,
            {
              openerPrompt: string | null;
              openerCompletion: string | null;
              openerConfidence: number | null;
              mergeTagContext: Record<string, unknown> | null;
            },
          ]
        >
      ).at(-1);
      expect(call?.[1].openerPrompt).toBeNull();
      expect(call?.[1].openerCompletion).toBeNull();
      expect(call?.[1].openerConfidence).toBeNull();
      expect(call?.[1].mergeTagContext).toBeNull();
    });

    it('opener audit + status flip are atomic — both happen inside the same $transaction call', async () => {
      // REQ-101 contract: per-send audit values + status flip must commit
      // together. The two writes happen inside ONE $transaction callback; if
      // the test ever sees them split across two transactions, the contract
      // is broken.
      const draft = makeDraft({
        cohortDraftId: 'cohort-uuid-1',
        generationStrategy: 'cohort_with_opener',
        openerContext: {
          opener: { prompt: 'p', completion: 'c', confidence: null },
          mergeTags: { firstName: 'Pat', projectName: 'Acme', daysSinceSignup: 1, opener: 'c' },
        },
      });
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      prisma.cohortDraft.findUnique.mockResolvedValueOnce({
        prompt: {},
        retrievedChunks: [],
        reasoning: 'cohort reason',
        confidence: 0.9,
      });

      await orchestrator.sendDraft('draft-uuid-1');

      // Exactly one commit tx (no compensation). createLog + draft.update
      // both invoked through the same tx client.
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
      expect(logRepo.createWithinTransaction).toHaveBeenCalledTimes(1);
      expect(prisma._txClient.draft.update).toHaveBeenCalledTimes(1);
    });
  });

  // ── Case 12: Unsubscribe URL builder failure paths ────────────────────────

  describe('unsubscribe URL builder', () => {
    it('throws (FAIL-CLOSED) when the builder throws — no DB transaction opened', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SendOrchestrator,
          { provide: PrismaService, useValue: prisma },
          { provide: SuppressionService, useValue: suppression },
          { provide: EmailRendererService, useValue: renderer },
          { provide: EmailSendLogRepository, useValue: logRepo },
          { provide: EmailDomainService, useValue: emailDomainService },
          { provide: ConfigService, useValue: configService },
          { provide: EMAIL_SENDER, useValue: sender },
          { provide: TemplateRendererService, useValue: templateRenderer },
          {
            provide: UnsubscribeTokenService,
            useValue: {
              buildUnsubscribeUrl: jest.fn().mockImplementation(() => {
                throw new Error('hmac secret missing');
              }),
            },
          },
        ],
      }).compile();
      const localOrchestrator = module.get<SendOrchestrator>(SendOrchestrator);

      await expect(localOrchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(
        /buildUnsubscribeUrl threw/,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('throws (FAIL-CLOSED) when the builder returns an empty string', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      const module: TestingModule = await Test.createTestingModule({
        providers: [
          SendOrchestrator,
          { provide: PrismaService, useValue: prisma },
          { provide: SuppressionService, useValue: suppression },
          { provide: EmailRendererService, useValue: renderer },
          { provide: EmailSendLogRepository, useValue: logRepo },
          { provide: EmailDomainService, useValue: emailDomainService },
          { provide: ConfigService, useValue: configService },
          { provide: EMAIL_SENDER, useValue: sender },
          { provide: TemplateRendererService, useValue: templateRenderer },
          {
            provide: UnsubscribeTokenService,
            useValue: { buildUnsubscribeUrl: jest.fn().mockReturnValue('') },
          },
        ],
      }).compile();
      const localOrchestrator = module.get<SendOrchestrator>(SendOrchestrator);

      await expect(localOrchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(
        /returned an empty URL/,
      );
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 13: Avatar URL building in footerData ───────────────────────────

  describe('avatar URL building', () => {
    it('builds a cache-busted avatar URL when avatar data exists and UNSUBSCRIBE_PUBLIC_URL_BASE is set', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      const updatedAt = new Date('2026-05-14T10:00:00Z');
      // First .setting.findUnique() call resolves avatar metadata; second
      // returns the fromLocalPart for resolveFromAddress.
      prisma.setting.findUnique
        .mockResolvedValueOnce({
          avatarData: Buffer.from('img'),
          avatarUpdatedAt: updatedAt,
        })
        .mockResolvedValueOnce({ fromLocalPart: 'hello' });

      // ConfigService.get returns the public base for the first call
      // (UNSUBSCRIBE_PUBLIC_URL_BASE lookup) and the trial parent for the
      // resolveFromAddress branch (not reached when dkimVerified=true).
      configService.get.mockReturnValueOnce('https://app.example.com');

      // Compiled output enables footerData propagation through templateRenderer.
      templateRenderer.compileDraft.mockImplementation(
        (_d: unknown, footer: { avatarUrl?: string }) =>
          Promise.resolve({ html: `<x>${footer.avatarUrl ?? 'none'}</x>`, text: 'compiled' }),
      );

      await orchestrator.sendDraft('draft-uuid-1');

      expect(templateRenderer.compileDraft).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({
          avatarUrl: `https://app.example.com/api/projects/project-uuid-1/avatar?v=${updatedAt.getTime()}`,
        }),
        null,
      );
    });

    it('omits avatarUrl when UNSUBSCRIBE_PUBLIC_URL_BASE is not configured', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);

      prisma.setting.findUnique
        .mockResolvedValueOnce({
          avatarData: Buffer.from('img'),
          avatarUpdatedAt: new Date(),
        })
        .mockResolvedValueOnce({ fromLocalPart: 'hello' });

      configService.get.mockReturnValueOnce(undefined);

      await orchestrator.sendDraft('draft-uuid-1');

      const calls = templateRenderer.compileDraft.mock.calls as Array<
        [unknown, { avatarUrl?: string }]
      >;
      const footer = calls.at(-1)?.[1];
      expect(footer?.avatarUrl).toBeUndefined();
    });
  });

  // ── Case 14: resolveFromAddress — no domain registered ────────────────────

  describe('resolveFromAddress', () => {
    it('throws when no Domain row is registered for the project', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      emailDomainService.getDomainForProject.mockResolvedValueOnce(null);

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(/no Domain registered/);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  // ── Case 15: rejectionCodeFor — inactive recipient + auth ─────────────────

  describe('rejection code mapping', () => {
    it('persists lastSendFailureCode=inactive_recipient on PostmarkInactiveRecipientError', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      sender.send.mockRejectedValueOnce(new PostmarkInactiveRecipientError('user@example.com'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(/inactive/i);

      const draftUpdateCalls = prisma._txClient.draft.update.mock.calls as Array<
        [{ data: { lastSendFailureCode?: string } }]
      >;
      const lastUpdate = draftUpdateCalls.at(-1)?.[0];
      expect(lastUpdate?.data.lastSendFailureCode).toBe('inactive_recipient');
    });

    it('persists lastSendFailureCode=provider_auth on PostmarkAuthError', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      sender.send.mockRejectedValueOnce(new PostmarkAuthError('Invalid server token'));

      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow(/invalid server token/i);

      const draftUpdateCalls = prisma._txClient.draft.update.mock.calls as Array<
        [{ data: { lastSendFailureCode?: string } }]
      >;
      const lastUpdate = draftUpdateCalls.at(-1)?.[0];
      expect(lastUpdate?.data.lastSendFailureCode).toBe('provider_auth');
    });
  });

  // ── Case 15a: compensation transaction itself fails — swallowed, original error rethrown ──

  describe('compensation failure', () => {
    it('rethrows the original send error even when the compensation tx itself fails', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      sender.send.mockRejectedValueOnce(new PostmarkClientError('Validation error', 422, 300));
      // First $transaction call (commit) succeeds via the default txFn mock;
      // second call (compensation) blows up.
      const txFn = prisma.$transaction;
      txFn.mockImplementationOnce((cb: (tx: unknown) => Promise<unknown>) => cb(prisma._txClient));
      txFn.mockImplementationOnce(() => Promise.reject(new Error('compensation deadlock')));

      // The orchestrator rethrows the ORIGINAL send error (not the compensation
      // error) so callers see the actionable provider failure.
      await expect(orchestrator.sendDraft('draft-uuid-1')).rejects.toThrow('Validation error');
      expect(prisma.$transaction).toHaveBeenCalledTimes(2);
    });
  });

  // ── Case 16: updateProviderMessageId failure is non-fatal ─────────────────

  describe('updateProviderMessageId failure', () => {
    it('does NOT throw when persisting the provider message ID fails (email already sent)', async () => {
      const draft = makeDraft();
      logRepo.findByDraftId.mockResolvedValueOnce(null);
      prisma.draft.findUnique.mockResolvedValueOnce(draft);
      logRepo.updateProviderMessageId.mockRejectedValueOnce(new Error('DB connection dropped'));

      // Send succeeds; only the post-send best-effort update fails.
      const result = await orchestrator.sendDraft('draft-uuid-1');
      expect(result).toEqual({ skipped: false, messageId: 'msg-id-from-provider' });
    });
  });
});
