/**
 * TemplateRendererService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * All Prisma and MjmlCompilerService calls are mocked.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { TemplateRendererService } from '../template-renderer.service.js';
import { MjmlCompilerService } from '../mjml-compiler.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import type { Draft } from '@prisma/client';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000010';

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'draft-uuid-1',
    projectId: PROJECT_ID,
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: 'Welcome to the app',
    bodyHtml: '<p>Hello!</p>',
    bodyText: 'Hello!',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    deadlineAt: null,
    sentAt: null,
    editedAt: null,
    postponedAt: null,
    skippedAt: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    templateId: null,
    templateSlots: null,
    sequenceEnrollmentId: null,
    sequenceStepId: null,
    ...overrides,
  };
}

function makeTemplate(overrides: Record<string, unknown> = {}) {
  return {
    id: TEMPLATE_ID,
    projectId: PROJECT_ID,
    name: 'plain-plain-v1',
    status: 'active',
    isDefault: true,
    brandProfileId: 'bp-uuid-1',
    brandSnapshot: {
      primary: '#222222',
      secondary: '#666666',
      accent: '#888888',
      neutral: '#EEEEEE',
      bg: '#FAFAFA',
      text: '#1F2937',
      font_heading: 'system-ui, sans-serif',
      font_body: 'system-ui, sans-serif',
      font_mono: 'ui-monospace, Menlo, monospace',
      vibe: 'plain',
      hero_hint: 'none',
      logo_url: '',
    },
    slotDefaults: {
      preheader: 'Your account is ready',
      greeting: 'there',
      cta_text: 'Open dashboard',
      cta_url: '#',
      signature: 'The team',
      logo_url: '',
    },
    mjmlSkeleton: '<mjml><!-- plain --></mjml>',
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeTemplateVersion() {
  return {
    id: 'tv-uuid-1',
    templateId: TEMPLATE_ID,
    version: 1,
    snapshot: {},
    createdAt: new Date(),
  };
}

// ---------------------------------------------------------------------------
// Prisma mock
// ---------------------------------------------------------------------------

function makePrismaMock() {
  return {
    template: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    templateVersion: {
      findFirst: jest.fn().mockResolvedValue(makeTemplateVersion()),
    },
  };
}

// ---------------------------------------------------------------------------
// MjmlCompilerService mock
// ---------------------------------------------------------------------------

const COMPILE_RESULT = { html: '<html>compiled</html>', text: 'compiled' };

function makeMjmlCompilerMock() {
  return {
    compile: jest.fn().mockReturnValue(COMPILE_RESULT),
  };
}

// ---------------------------------------------------------------------------
// ConfigService mock factory
// ---------------------------------------------------------------------------

function makeConfigMock(useTemplates: boolean) {
  return {
    get: jest.fn().mockReturnValue(useTemplates),
  };
}

// ---------------------------------------------------------------------------
// Suite
// ---------------------------------------------------------------------------

describe('TemplateRendererService', () => {
  let service: TemplateRendererService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let mjmlCompiler: ReturnType<typeof makeMjmlCompilerMock>;
  let configMock: ReturnType<typeof makeConfigMock>;

  async function buildModule(useTemplates: boolean) {
    prisma = makePrismaMock();
    mjmlCompiler = makeMjmlCompilerMock();
    configMock = makeConfigMock(useTemplates);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateRendererService,
        { provide: PrismaService, useValue: prisma },
        { provide: MjmlCompilerService, useValue: mjmlCompiler },
        { provide: ConfigService, useValue: configMock },
      ],
    }).compile();

    service = module.get<TemplateRendererService>(TemplateRendererService);
  }

  // ── Case 1: flag OFF + no default template → returns null ─────────────────

  describe('flag off + no default template', () => {
    it('returns null so caller falls back to legacy bodyHtml/bodyText', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(null);

      const result = await service.compileDraft(makeDraft());

      expect(result).toBeNull();
      expect(mjmlCompiler.compile).not.toHaveBeenCalled();
    });
  });

  // ── Case 2: flag ON + no default template → throws TemplateCompileError ──

  describe('flag on + no default template', () => {
    it('throws TemplateCompileError(no_default_template)', async () => {
      await buildModule(true);
      prisma.template.findFirst.mockResolvedValue(null);

      await expect(service.compileDraft(makeDraft())).rejects.toMatchObject({
        code: 'no_default_template',
      });
    });
  });

  // ── Case 3: default template found → compile succeeds ─────────────────────

  describe('default template found', () => {
    it('calls MjmlCompilerService.compile and returns { html, text }', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());
      prisma.templateVersion.findFirst.mockResolvedValue(makeTemplateVersion());

      const draft = makeDraft({ bodyText: 'Hello!\n\nWelcome.' });
      const result = await service.compileDraft(draft);

      expect(result).toEqual(COMPILE_RESULT);
      expect(mjmlCompiler.compile).toHaveBeenCalledWith(
        'plain',
        expect.objectContaining({
          subject: 'Welcome to the app',
          // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
          body_paragraphs: expect.arrayContaining(['Hello!']),
        }),
        expect.objectContaining({ primary: '#222222' }),
      );
    });
  });

  // ── Case 4: explicit templateId → loads template by id ───────────────────

  describe('explicit templateId on draft', () => {
    it('loads template by templateId, merges draft.templateSlots over slotDefaults', async () => {
      await buildModule(false);
      const template = makeTemplate({ name: 'plain-plain-v1', isDefault: false });
      prisma.template.findUnique.mockResolvedValue(template);
      prisma.templateVersion.findFirst.mockResolvedValue(makeTemplateVersion());

      const draftSlots = { cta_text: 'Draft CTA' };
      const draft = makeDraft({
        templateId: TEMPLATE_ID,
        templateSlots: draftSlots as unknown as import('@prisma/client').Prisma.JsonValue,
      });

      const result = await service.compileDraft(draft);

      expect(result).toEqual(COMPILE_RESULT);
      // Draft slots should WIN over slotDefaults.
      expect(mjmlCompiler.compile).toHaveBeenCalledWith(
        'plain',
        expect.objectContaining({ cta_text: 'Draft CTA' }),
        expect.objectContaining({ primary: '#222222' }),
      );
    });
  });

  // ── Case 5: unparseable skeleton name → TemplateCompileError ─────────────

  describe('unparseable skeleton name', () => {
    it('throws TemplateCompileError(skeleton_name_unparseable) for bad template name', async () => {
      await buildModule(false);
      const template = makeTemplate({ name: 'not-a-valid-name-v1' });
      prisma.template.findFirst.mockResolvedValue(template);
      prisma.templateVersion.findFirst.mockResolvedValue(makeTemplateVersion());

      await expect(service.compileDraft(makeDraft())).rejects.toMatchObject({
        code: 'skeleton_name_unparseable',
      });
    });
  });
});
