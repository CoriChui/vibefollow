/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
/**
 * TemplateRendererService unit tests for the v2 component pipeline.
 * TZ=UTC enforced by jest.setup.cjs.
 *
 * Prisma + ComponentComposerService are mocked. The renderer's job at
 * this layer is to load the right Template, resolve the Composition
 * (preferred or legacy-converted), substitute placeholders, and call
 * composer.render() with the right args.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { TemplateRendererService, stripLeadingGreeting } from '../template-renderer.service.js';
import { ComponentComposerService } from '../components/mjml-composer.service.js';
import { PrismaService } from '../../../database/prisma.service.js';
import { TemplateCompileError } from '../template-compile-error.js';
import type { Draft } from '@prisma/client';
import type { Composition } from '../components/types.js';

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000010';

const RENDER_RESULT = { html: '<html>compiled</html>', text: 'compiled' };

function makeDraft(overrides: Partial<Draft> = {}): Draft {
  return {
    id: 'draft-uuid-1',
    projectId: PROJECT_ID,
    trackedUserId: 'tu-uuid-1',
    triggerRule: 'welcome',
    status: 'pending',
    subject: 'Welcome to the app',
    subjectAlt: null,
    bodyHtml: '<p>Hello!</p>',
    bodyText: 'Hello!',
    ctaText: null,
    ctaUrl: null,
    reasoning: null,
    confidence: null,
    escalateToHuman: false,
    escalationReason: null,
    escalationNotes: null,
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
    llmInputTokens: null,
    llmCachedInputTokens: null,
    llmCacheCreationTokens: null,
    llmOutputTokens: null,
    llmCostMicroUsd: null,
    llmModel: null,
    cohortDraftId: null,
    generationStrategy: 'per_user_sonnet',
    forceSend: false,
    lastSendFailureCode: null,
    lastSendFailureAt: null,
    prompt: null,
    retrievedChunks: null,
    openerContext: null,
    ...overrides,
  };
}

function makeComposition(): Composition {
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  return {
    vibe: 'minimal',
    components: [
      { id: id(1), type: 'preheader', text: 'Welcome' },
      { id: id(2), type: 'greeting', text: 'Hi {{first_name}},' },
      { id: id(3), type: 'body', paragraphs: ['Default body paragraph.'] },
      {
        id: id(4),
        type: 'cta',
        variant: 'button',
        label: 'Open',
        url: 'https://example.com',
      },
      { id: id(5), type: 'signature', name: 'The team' },
      { id: id(6), type: 'footer' },
    ],
  };
}

function makeTemplate(overrides: Record<string, unknown> = {}) {
  return {
    id: TEMPLATE_ID,
    projectId: PROJECT_ID,
    name: 'minimal-minimal-v1',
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
      vibe: 'minimal',
      hero_hint: 'none',
      logo_url: '',
    },
    slotDefaults: { composition: makeComposition() },
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makePrismaMock(homepageUrl: string | null = 'https://acme.io') {
  return {
    template: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
    },
    templateVersion: {
      findFirst: jest.fn().mockResolvedValue({}),
    },
    project: {
      findUnique: jest.fn().mockResolvedValue({ id: PROJECT_ID, homepageUrl }),
    },
  };
}

function makeComposerMock() {
  return {
    compose: jest.fn().mockReturnValue('<mjml/>'),
    render: jest.fn().mockReturnValue(RENDER_RESULT),
  };
}

function makeConfigMock(useTemplates: boolean) {
  return { get: jest.fn().mockReturnValue(useTemplates) };
}

describe('TemplateRendererService (v2 components)', () => {
  let service: TemplateRendererService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let composer: ReturnType<typeof makeComposerMock>;

  async function buildModule(
    useTemplates: boolean,
    homepageUrl: string | null = 'https://acme.io',
  ) {
    prisma = makePrismaMock(homepageUrl);
    composer = makeComposerMock();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        TemplateRendererService,
        { provide: PrismaService, useValue: prisma },
        { provide: ComponentComposerService, useValue: composer },
        { provide: ConfigService, useValue: makeConfigMock(useTemplates) },
      ],
    }).compile();
    service = module.get<TemplateRendererService>(TemplateRendererService);
  }

  describe('compileDraft — no default template', () => {
    it('returns null when flag is off and no default exists (legacy fallback)', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(null);
      const result = await service.compileDraft(makeDraft());
      expect(result).toBeNull();
      expect(composer.render).not.toHaveBeenCalled();
    });

    it('throws TemplateCompileError(no_default_template) when flag is on and no default exists', async () => {
      await buildModule(true);
      prisma.template.findFirst.mockResolvedValue(null);
      await expect(service.compileDraft(makeDraft())).rejects.toMatchObject({
        code: 'no_default_template',
      });
    });
  });

  describe('compileDraft — composition pipeline', () => {
    it('renders via composer when slot_defaults.composition is present', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      const draft = makeDraft({ bodyText: 'Thanks for joining.\n\nWelcome aboard.' });
      const result = await service.compileDraft(draft);

      expect(result).toEqual(RENDER_RESULT);
      expect(composer.render).toHaveBeenCalledTimes(1);
      const [composition, tokens, footer] = composer.render.mock.calls[0];
      expect((composition as Composition).vibe).toBe('minimal');
      // Body component should have been replaced with split paragraphs from draft.
      const body = (composition as Composition).components.find((c) => c.type === 'body');
      expect(body && body.type === 'body' && body.paragraphs).toEqual([
        'Thanks for joining.',
        'Welcome aboard.',
      ]);
      expect((tokens as Record<string, unknown>).primary).toBe('#222222');
      // Footer is undefined here — the composer skips the Footer component
      // and the upstream EmailRendererService still owns footer rendering.
      expect(footer).toBeUndefined();
    });

    it('substitutes {{first_name}} placeholders to keep previews clean', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      await service.compileDraft(makeDraft({ bodyText: null, bodyHtml: null }));

      const composition = composer.render.mock.calls[0][0] as Composition;
      const greeting = composition.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hi there,');
    });

    it('honours draft.templateSlots.composition override when present', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      const overrideComposition = makeComposition();
      // Tweak the override so we can recognise it.
      const greeting = overrideComposition.components.find((c) => c.type === 'greeting');
      if (greeting && greeting.type === 'greeting') greeting.text = 'Hola amigo,';

      const draft = makeDraft({
        templateId: TEMPLATE_ID,
        templateSlots: {
          composition: overrideComposition,
        } as unknown as import('@prisma/client').Prisma.JsonValue,
      });
      prisma.template.findUnique.mockResolvedValue(makeTemplate({ isDefault: false }));

      await service.compileDraft(draft);

      const composition = composer.render.mock.calls[0][0] as Composition;
      const composedGreeting = composition.components.find((c) => c.type === 'greeting');
      expect(
        composedGreeting && composedGreeting.type === 'greeting' && composedGreeting.text,
      ).toBe('Hola amigo,');
    });

    it('falls back to legacy-to-composition conversion when slot_defaults.composition is absent', async () => {
      await buildModule(false);
      const legacyTemplate = makeTemplate({
        slotDefaults: {
          preheader: 'Legacy preheader',
          greeting: 'Hey there,',
          body_paragraphs: ['Legacy paragraph.'],
          cta_label: 'Click',
          cta_url: 'https://example.com',
          signature: 'Legacy team',
        },
      });
      prisma.template.findFirst.mockResolvedValue(legacyTemplate);

      const result = await service.compileDraft(makeDraft());

      expect(result).toEqual(RENDER_RESULT);
      expect(composer.render).toHaveBeenCalledTimes(1);
      const composition = composer.render.mock.calls[0][0] as Composition;
      // Legacy converter chooses minimal for unparsed names.
      expect(composition.vibe).toBe('minimal');
      const greeting = composition.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hey there,');
    });
  });

  describe('stripLeadingGreeting', () => {
    it('strips a leading "Hey Igor," salutation line', () => {
      expect(stripLeadingGreeting('Hey Igor,\n\nThanks for joining.')).toBe('Thanks for joining.');
    });

    it('strips a variety of salutation openers', () => {
      expect(stripLeadingGreeting('Hi Sam,\n\nWelcome.')).toBe('Welcome.');
      expect(stripLeadingGreeting('Hello there!\n\nWelcome.')).toBe('Welcome.');
      expect(stripLeadingGreeting('Dear Pat,\n\nWelcome.')).toBe('Welcome.');
      expect(stripLeadingGreeting('Привет, Игорь!\n\nДобро пожаловать.')).toBe('Добро пожаловать.');
      expect(stripLeadingGreeting('Здравствуйте,\n\nДобро пожаловать.')).toBe('Добро пожаловать.');
    });

    it('strips only the FIRST salutation line, leaving later content intact', () => {
      expect(stripLeadingGreeting('Hi Igor,\n\nHey, thanks for joining.')).toBe(
        'Hey, thanks for joining.',
      );
    });

    it('leaves the text untouched when it does not open with a salutation', () => {
      const body = 'Thanks for joining. Hi there is a phrase in here.';
      expect(stripLeadingGreeting(body)).toBe(body);
    });

    it('does not strip a long line that merely starts with a greeting word', () => {
      const body = 'Hi everyone who signed up this week deserves a quick note about changes.';
      expect(stripLeadingGreeting(body)).toBe(body);
    });
  });

  describe('compileDraft — greeting injection', () => {
    it('drops the body salutation so only the greeting component remains', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      await service.compileDraft(makeDraft({ bodyText: 'Hey Igor,\n\nThanks for joining us.' }));

      const composition = composer.render.mock.calls[0][0] as Composition;
      const body = composition.components.find((c) => c.type === 'body');
      const paragraphs = body && body.type === 'body' ? body.paragraphs : [];
      expect(paragraphs).toEqual(['Thanks for joining us.']);
    });

    it('resolves {{first_name}} to the recipientFirstName when provided', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      await service.compileDraft(makeDraft({ bodyText: null, bodyHtml: null }), undefined, 'Igor');

      const composition = composer.render.mock.calls[0][0] as Composition;
      const greeting = composition.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hi Igor,');
    });

    it('keeps the "there" fallback when recipientFirstName is empty', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());

      await service.compileDraft(makeDraft({ bodyText: null, bodyHtml: null }), undefined, '  ');

      const composition = composer.render.mock.calls[0][0] as Composition;
      const greeting = composition.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hi there,');
    });
  });

  describe('compileDraft — preheader override from draft', () => {
    function compositionWithRussianPreheader(): Composition {
      const base = makeComposition();
      return {
        ...base,
        components: base.components.map((c) =>
          c.type === 'preheader' ? { ...c, text: 'Что помешало вам остаться' } : c,
        ),
      };
    }

    it('overrides the stale template preheader with the draft subject', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: compositionWithRussianPreheader() } }),
      );

      await service.compileDraft(
        makeDraft({
          subject: 'Welcome to VibeSEO, Igor',
          bodyText: 'Thanks for signing up. Here is how to get started.',
        }),
      );

      const composition = composer.render.mock.calls[0][0] as Composition;
      const preheader = composition.components.find((c) => c.type === 'preheader');
      const text = preheader && preheader.type === 'preheader' ? preheader.text : '';
      expect(text).toBe('Welcome to VibeSEO, Igor');
      expect(text).not.toContain('Что помешало');
    });

    it('falls back to the first sentence of bodyText when subject is empty', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: compositionWithRussianPreheader() } }),
      );

      await service.compileDraft(
        makeDraft({
          subject: '   ',
          bodyText: 'Welcome aboard. Here is your second sentence.',
        }),
      );

      const composition = composer.render.mock.calls[0][0] as Composition;
      const preheader = composition.components.find((c) => c.type === 'preheader');
      const text = preheader && preheader.type === 'preheader' ? preheader.text : '';
      expect(text).toBe('Welcome aboard.');
      expect(text).not.toContain('Что помешало');
    });

    it('truncates an overly long subject to 120 chars', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());
      const longSubject = 'A'.repeat(200);

      await service.compileDraft(makeDraft({ subject: longSubject }));

      const composition = composer.render.mock.calls[0][0] as Composition;
      const preheader = composition.components.find((c) => c.type === 'preheader');
      const text = preheader && preheader.type === 'preheader' ? preheader.text : '';
      expect(text.length).toBe(120);
    });

    it('leaves the existing preheader when subject and body are both empty', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: compositionWithRussianPreheader() } }),
      );

      await service.compileDraft(makeDraft({ subject: '', bodyText: null, bodyHtml: null }));

      const composition = composer.render.mock.calls[0][0] as Composition;
      const preheader = composition.components.find((c) => c.type === 'preheader');
      const text = preheader && preheader.type === 'preheader' ? preheader.text : '';
      expect(text).toBe('Что помешало вам остаться');
    });
  });

  describe('compileDraft — CTA ground-truth rewrite', () => {
    it('rewrites a foreign-host CTA url to project homepageUrl before passing to composer', async () => {
      await buildModule(false);

      // Template whose composition CTA is on a foreign host (hallucinated url).
      const foreignCtaComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: 'https://hallucinated.example/path' } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: foreignCtaComposition } }),
      );

      await service.compileDraft(makeDraft());

      expect(composer.render).toHaveBeenCalledTimes(1);
      const composition = composer.render.mock.calls[0][0] as Composition;
      const cta = composition.components.find((c) => c.type === 'cta');
      // Must be rewritten to the project homepage origin root
      expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
      // Must NOT be the hallucinated/cross-origin url
      expect(cta && cta.type === 'cta' && cta.url).not.toContain('hallucinated.example');
    });

    it('roots a same-origin CTA url to the homepage origin (path discarded — root-only policy)', async () => {
      await buildModule(false);

      const deepLink = 'https://acme.io/dashboard/start';
      const sameOriginComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: deepLink } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: sameOriginComposition } }),
      );

      await service.compileDraft(makeDraft());

      const composition = composer.render.mock.calls[0][0] as Composition;
      const cta = composition.components.find((c) => c.type === 'cta');
      // Policy: same-domain path is also rooted — domain root always resolves.
      expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
    });

    it('throws TemplateCompileError(unresolvable_cta_url) when CTA and homepageUrl are both unusable', async () => {
      await buildModule(false, null); // null homepageUrl

      const brokenCtaComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: '#' } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: brokenCtaComposition } }),
      );

      await expect(service.compileDraft(makeDraft())).rejects.toMatchObject({
        code: 'unresolvable_cta_url',
        name: 'TemplateCompileError',
      });
    });

    it('throws TemplateCompileError (not a generic Error) for unresolvable CTA', async () => {
      await buildModule(false, null);

      const brokenCtaComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: '#' } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: brokenCtaComposition } }),
      );

      await expect(service.compileDraft(makeDraft())).rejects.toBeInstanceOf(TemplateCompileError);
    });

    it('never ships https://example.com as a CTA url in the compiled output', async () => {
      await buildModule(false);

      // CTA is example.com — a foreign host that must be replaced with acme.io.
      const exampleComposition: Composition = {
        ...makeComposition(),
        // makeComposition() already has example.com — use it as-is to verify replacement
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: exampleComposition } }),
      );

      await service.compileDraft(makeDraft());

      const composition = composer.render.mock.calls[0][0] as Composition;
      for (const c of composition.components) {
        if (c.type === 'cta') {
          expect((c as { url: string }).url).not.toContain('example.com');
        }
      }
    });
  });

  describe('compileDefaultForProject', () => {
    it('returns null when project has no default template', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(null);
      expect(await service.compileDefaultForProject(PROJECT_ID)).toBeNull();
    });

    it('renders the default template with subject pulled from slot_defaults.subjectSamples', async () => {
      await buildModule(false);
      const template = makeTemplate({
        slotDefaults: {
          composition: makeComposition(),
          subjectSamples: ['Subject A', 'Subject B'],
        },
      });
      prisma.template.findFirst.mockResolvedValue(template);

      const result = await service.compileDefaultForProject(PROJECT_ID);

      expect(result).toEqual({ ...RENDER_RESULT, subject: 'Subject A' });
      expect(composer.render).toHaveBeenCalledTimes(1);
    });

    it('uses caller-supplied FooterData when provided', async () => {
      await buildModule(false);
      prisma.template.findFirst.mockResolvedValue(makeTemplate());
      const footer = {
        brandName: 'Acme',
        unsubscribeUrl: 'https://example.com/u/abc',
      };
      await service.compileDefaultForProject(PROJECT_ID, footer);
      const passedFooter = composer.render.mock.calls[0][2];
      expect(passedFooter).toEqual(footer);
    });

    it('rewrites a cross-origin CTA url to the project homepageUrl (Fix 3: test-send path)', async () => {
      // compileDefaultForProject must run rewriteCompositionCtaUrls just like
      // compileDraft does, so a cross-origin or empty CTA never ships raw.
      await buildModule(false);
      const crossOriginComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: 'https://hallucinated.example/path' } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: crossOriginComposition } }),
      );

      await service.compileDefaultForProject(PROJECT_ID);

      expect(composer.render).toHaveBeenCalledTimes(1);
      const composition = composer.render.mock.calls[0][0] as Composition;
      const cta = composition.components.find((c) => c.type === 'cta');
      // Must be rewritten to the project homepage origin root
      expect(cta && cta.type === 'cta' && cta.url).toBe('https://acme.io/');
      expect(cta && cta.type === 'cta' && cta.url).not.toContain('hallucinated.example');
    });

    it('throws TemplateCompileError(unresolvable_cta_url) from compileDefaultForProject when CTA and homepageUrl are both unusable', async () => {
      // Fail-closed: if homepageUrl is null and CTA is empty, must throw.
      await buildModule(false, null);
      const brokenComposition: Composition = {
        ...makeComposition(),
        components: makeComposition().components.map((c) =>
          c.type === 'cta' ? { ...c, url: '' } : c,
        ),
      };
      prisma.template.findFirst.mockResolvedValue(
        makeTemplate({ slotDefaults: { composition: brokenComposition } }),
      );

      await expect(service.compileDefaultForProject(PROJECT_ID)).rejects.toMatchObject({
        code: 'unresolvable_cta_url',
        name: 'TemplateCompileError',
      });
    });
  });
});
