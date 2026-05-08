/**
 * ComponentPatchService unit tests.
 *
 * The composer is mocked. Prisma is mocked at the call sites we hit.
 * Each test exercises one mutation path and asserts:
 *   - the validator gates illegal compositions before any DB write,
 *   - the persisted Composition reflects the mutation,
 *   - the head-version concurrency guard fires on stale reads.
 */

import { Test } from '@nestjs/testing';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { ComponentPatchService } from '../component-patch.service.js';
import { ComponentComposerService } from '../mjml-composer.service.js';
import { PrismaService } from '../../../../database/prisma.service.js';
import { ProjectsService } from '../../../projects/projects.service.js';
import type { Composition } from '../types.js';

const FOUNDER_ID = '00000000-0000-4000-8000-0000000000F0';
const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000010';
const HEAD_VERSION_ID = '00000000-0000-4000-8000-0000000000A0';

function id(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

function makeComposition(): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: id(1), type: 'preheader', text: 'Welcome' },
      { id: id(2), type: 'greeting', text: 'Hi {{first_name}},' },
      { id: id(3), type: 'body', paragraphs: ['Default body.'] },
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

function makeTemplate(c: Composition = makeComposition()) {
  return {
    id: TEMPLATE_ID,
    projectId: PROJECT_ID,
    name: 'minimal-minimal-v1',
    status: 'active',
    isDefault: true,
    brandProfileId: 'bp-1',
    brandSnapshot: { primary: '#FF5722' },
    slotDefaults: { composition: c, subjectSamples: ['s1', 's2', 's3'] },
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeHeadVersion(c: Composition = makeComposition()) {
  return {
    id: HEAD_VERSION_ID,
    templateId: TEMPLATE_ID,
    version: 1,
    snapshot: { composition: c },
    createdAt: new Date(),
  };
}

function makePrismaMock(template = makeTemplate(), headVersion = makeHeadVersion()) {
  let nextVersion = 2;
  return {
    template: {
      findFirst: jest.fn().mockResolvedValue(template),
      update: jest.fn().mockResolvedValue(template),
    },
    templateVersion: {
      findFirst: jest.fn().mockResolvedValue(headVersion),
      create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({ id: id(100 + nextVersion), version: nextVersion++, ...data }),
      ),
    },
    templateEdit: {
      create: jest.fn().mockResolvedValue({ id: 'edit-1' }),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      // Inline the tx callback with the same mock. The mutation path uses
      // findFirst on templateVersion inside the tx for the concurrency guard,
      // and create on templateVersion + templateEdit + template.update.
      const tx = {
        templateVersion: {
          findFirst: jest.fn().mockResolvedValue(headVersion),
          create: jest.fn(({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({ id: id(100 + nextVersion), version: nextVersion++, ...data }),
          ),
        },
        templateEdit: { create: jest.fn().mockResolvedValue({ id: 'edit-1' }) },
        template: { update: jest.fn().mockResolvedValue(template) },
      };
      // Expose for assertions
      tx.templateVersion.findFirst.mockResolvedValue(headVersion);
      return fn(tx);
    }),
  };
}

function makeComposerMock() {
  return {
    compose: jest.fn().mockReturnValue('<mjml/>'),
    render: jest.fn().mockReturnValue({ html: '<html/>', text: 'text' }),
  };
}

function makeProjectsMock() {
  return {
    getOwned: jest.fn().mockResolvedValue({ id: PROJECT_ID, founderId: FOUNDER_ID }),
  };
}

async function buildService(
  prisma = makePrismaMock(),
  composer = makeComposerMock(),
  projects = makeProjectsMock(),
): Promise<{
  service: ComponentPatchService;
  prisma: ReturnType<typeof makePrismaMock>;
  composer: ReturnType<typeof makeComposerMock>;
  projects: ReturnType<typeof makeProjectsMock>;
}> {
  const moduleRef = await Test.createTestingModule({
    providers: [
      ComponentPatchService,
      { provide: PrismaService, useValue: prisma },
      { provide: ComponentComposerService, useValue: composer },
      { provide: ProjectsService, useValue: projects },
    ],
  }).compile();
  return {
    service: moduleRef.get(ComponentPatchService),
    prisma,
    composer,
    projects,
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

describe('ComponentPatchService', () => {
  describe('listComponents', () => {
    it('returns the head composition + version id', async () => {
      const { service } = await buildService();
      const result = await service.listComponents({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        founderId: FOUNDER_ID,
      });
      expect(result.headVersionId).toBe(HEAD_VERSION_ID);
      expect(result.composition.components.find((c) => c.type === 'greeting')).toBeDefined();
    });
  });

  describe('preview', () => {
    it('runs the mutator in-memory and renders before/after', async () => {
      const { service, composer } = await buildService();
      const result = await service.preview({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        founderId: FOUNDER_ID,
        mutate: (c) => ({
          ...c,
          components: c.components.map((comp) =>
            comp.type === 'greeting' ? { ...comp, text: 'Hola amigo,' } : comp,
          ),
        }),
      });
      expect(composer.render).toHaveBeenCalledTimes(2);
      const after = result.composition;
      const greeting = after.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hola amigo,');
    });

    it('throws BadRequest when the mutated composition fails validation', async () => {
      const { service } = await buildService();
      await expect(
        service.preview({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          founderId: FOUNDER_ID,
          // Drop the body component → validator flags no_body_variant.
          mutate: (c) => ({
            ...c,
            components: c.components.filter((comp) => comp.type !== 'body'),
          }),
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('setComponentSlot', () => {
    it('updates the matched component and persists a new TemplateVersion', async () => {
      const { service, prisma } = await buildService();
      const result = await service.setComponentSlot({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: id(2),
        founderId: FOUNDER_ID,
        patch: { type: 'greeting', text: 'Hola amigo,' },
      });
      expect(result.parentVersionId).toBe(HEAD_VERSION_ID);
      const greeting = result.composition.components.find((c) => c.type === 'greeting');
      expect(greeting && greeting.type === 'greeting' && greeting.text).toBe('Hola amigo,');
      expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('throws when the patch type does not match the component type', async () => {
      const { service } = await buildService();
      await expect(
        service.setComponentSlot({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          componentId: id(2), // greeting
          founderId: FOUNDER_ID,
          patch: { type: 'body', paragraphs: ['x'] },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('throws NotFound when the component id is not present', async () => {
      const { service } = await buildService();
      await expect(
        service.setComponentSlot({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          componentId: 'nonexistent-id',
          founderId: FOUNDER_ID,
          patch: { type: 'greeting', text: 'x' },
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });

  describe('setComponentStyle', () => {
    it('merges overrides by default', async () => {
      const composition = makeComposition();
      const greeting = composition.components.find((c) => c.type === 'greeting');
      if (greeting) greeting.styleOverrides = { fontStyle: 'italic' };
      const prisma = makePrismaMock(makeTemplate(composition), makeHeadVersion(composition));
      const { service } = await buildService(prisma);

      const result = await service.setComponentStyle({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: id(2),
        founderId: FOUNDER_ID,
        overrides: { fontSize: '22px' },
      });
      const updated = result.composition.components.find((c) => c.type === 'greeting');
      expect(updated?.styleOverrides).toEqual({ fontStyle: 'italic', fontSize: '22px' });
    });

    it('replaces overrides when merge=false', async () => {
      const composition = makeComposition();
      const greeting = composition.components.find((c) => c.type === 'greeting');
      if (greeting) greeting.styleOverrides = { fontStyle: 'italic' };
      const prisma = makePrismaMock(makeTemplate(composition), makeHeadVersion(composition));
      const { service } = await buildService(prisma);

      const result = await service.setComponentStyle({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: id(2),
        founderId: FOUNDER_ID,
        overrides: { fontSize: '22px' },
        merge: false,
      });
      const updated = result.composition.components.find((c) => c.type === 'greeting');
      expect(updated?.styleOverrides).toEqual({ fontSize: '22px' });
    });
  });

  describe('addComponent', () => {
    it('inserts a new optional component in canonical position', async () => {
      const { service } = await buildService();
      const result = await service.addComponent({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        founderId: FOUNDER_ID,
        spec: { type: 'title', data: { text: 'Welcome aboard' } },
      });
      const types = result.composition.components.map((c) => c.type);
      // Title sits between preheader and greeting in the canonical sequence.
      expect(types.indexOf('title')).toBeGreaterThan(types.indexOf('preheader'));
      expect(types.indexOf('title')).toBeLessThan(types.indexOf('greeting'));
    });

    it('rejects components forbidden in the vibe', async () => {
      const { service } = await buildService();
      await expect(
        service.addComponent({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          founderId: FOUNDER_ID,
          spec: { type: 'pull_quote', data: { quote: 'x' } },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('removeComponent', () => {
    it('refuses to remove a required component', async () => {
      const { service } = await buildService();
      await expect(
        service.removeComponent({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          componentId: id(2), // greeting (required)
          founderId: FOUNDER_ID,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('refuses to remove the body variant', async () => {
      const { service } = await buildService();
      await expect(
        service.removeComponent({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          componentId: id(3), // body
          founderId: FOUNDER_ID,
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('removes an optional component cleanly', async () => {
      // Add a Title first, then remove it.
      const composition = makeComposition();
      const titleId = id(99);
      composition.components.splice(1, 0, { id: titleId, type: 'title', text: 'Welcome' });
      const prisma = makePrismaMock(makeTemplate(composition), makeHeadVersion(composition));
      const { service } = await buildService(prisma);

      const result = await service.removeComponent({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: titleId,
        founderId: FOUNDER_ID,
      });
      expect(result.composition.components.find((c) => c.id === titleId)).toBeUndefined();
    });
  });

  describe('concurrency guard', () => {
    it('throws ConflictException when head version changes mid-flight', async () => {
      const composition = makeComposition();
      const headVersion = makeHeadVersion(composition);
      const stale = { ...headVersion, id: 'different-version-id' };
      const prisma = makePrismaMock(makeTemplate(composition), headVersion);
      // Make the in-tx findFirst return a different head than the pre-tx read.
      prisma.$transaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
        const tx = {
          templateVersion: {
            findFirst: jest.fn().mockResolvedValue(stale),
            create: jest.fn(),
          },
          templateEdit: { create: jest.fn() },
          template: { update: jest.fn() },
        };
        return fn(tx);
      });
      const { service } = await buildService(prisma);

      await expect(
        service.setComponentSlot({
          projectId: PROJECT_ID,
          templateId: TEMPLATE_ID,
          componentId: id(2),
          founderId: FOUNDER_ID,
          patch: { type: 'greeting', text: 'x' },
        }),
      ).rejects.toBeInstanceOf(ConflictException);
    });
  });
});
