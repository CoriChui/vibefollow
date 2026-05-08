/**
 * CompositionController unit tests — controller delegates to a mocked
 * ComponentPatchService. The patch service has its own validator + mock
 * coverage; here we only verify route wiring + body parsing.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { BadRequestException } from '@nestjs/common';
import { CompositionController } from '../composition.controller.js';
import { ComponentPatchService } from '../components/component-patch.service.js';
import type { Composition } from '../components/types.js';

const FOUNDER = {
  id: '00000000-0000-4000-8000-0000000000F0',
  email: 'founder@example.com',
} as unknown as Parameters<CompositionController['list']>[0];

const PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const TEMPLATE_ID = '00000000-0000-4000-8000-000000000010';

function makeComposition(): Composition {
  return {
    vibe: 'minimal',
    components: [
      { id: 'preheader-id', type: 'preheader', text: 'Welcome' },
      { id: 'greeting-id', type: 'greeting', text: 'Hi {{first_name}},' },
      { id: 'body-id', type: 'body', paragraphs: ['Default.'] },
      {
        id: 'cta-id',
        type: 'cta',
        variant: 'button',
        label: 'Open',
        url: 'https://example.com',
      },
      { id: 'sig-id', type: 'signature', name: 'The team' },
      { id: 'footer-id', type: 'footer' },
    ],
  };
}

function makePatchResult(composition: Composition = makeComposition()) {
  return {
    templateId: TEMPLATE_ID,
    newVersionId: 'new-version-id',
    parentVersionId: 'parent-version-id',
    composition,
  };
}

describe('CompositionController', () => {
  let controller: CompositionController;
  let patchSvc: jest.Mocked<ComponentPatchService>;

  beforeEach(async () => {
    patchSvc = {
      listComponents: jest.fn(),
      preview: jest.fn(),
      setComponentSlot: jest.fn(),
      setComponentStyle: jest.fn(),
      addComponent: jest.fn(),
      removeComponent: jest.fn(),
    } as unknown as jest.Mocked<ComponentPatchService>;

    const module: TestingModule = await Test.createTestingModule({
      controllers: [CompositionController],
      providers: [{ provide: ComponentPatchService, useValue: patchSvc }],
    }).compile();

    controller = module.get(CompositionController);
  });

  describe('GET (list)', () => {
    it('returns the composition + headVersionId', async () => {
      patchSvc.listComponents.mockResolvedValue({
        composition: makeComposition(),
        headVersionId: 'head-id',
      });
      const res = await controller.list(FOUNDER, PROJECT_ID, TEMPLATE_ID);
      expect(res.data.headVersionId).toBe('head-id');
      expect(res.data.composition.vibe).toBe('minimal');
      expect(patchSvc.listComponents).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        founderId: FOUNDER.id,
      });
    });
  });

  describe('POST /components (add)', () => {
    it('adds the component and returns the new composition', async () => {
      patchSvc.addComponent.mockResolvedValue(makePatchResult());
      const res = await controller.addComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, {
        type: 'title',
        data: { text: 'Welcome aboard' },
      });
      expect(res.data.newVersionId).toBe('new-version-id');
      expect(patchSvc.addComponent).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        founderId: FOUNDER.id,
        spec: { type: 'title', data: { text: 'Welcome aboard' } },
      });
    });

    it('rejects unknown component types', async () => {
      await expect(
        controller.addComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, {
          type: 'preheader', // required type — not addable
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('PATCH /components/:id', () => {
    it('routes slot patches to setComponentSlot', async () => {
      patchSvc.setComponentSlot.mockResolvedValue(makePatchResult());
      const res = await controller.patchComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, 'greeting-id', {
        slot: { type: 'greeting', text: 'Hola amigo,' },
      });
      expect(res.data.newVersionId).toBe('new-version-id');
      expect(patchSvc.setComponentSlot).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: 'greeting-id',
        founderId: FOUNDER.id,
        patch: { type: 'greeting', text: 'Hola amigo,' },
      });
    });

    it('routes style patches to setComponentStyle (default merge=undefined → service decides)', async () => {
      patchSvc.setComponentStyle.mockResolvedValue(makePatchResult());
      await controller.patchComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, 'greeting-id', {
        style: { overrides: { fontSize: '22px' } },
      });
      expect(patchSvc.setComponentStyle).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: 'greeting-id',
        founderId: FOUNDER.id,
        overrides: { fontSize: '22px' },
        merge: undefined,
      });
    });

    it('rejects body that has both slot AND style (must be one or the other)', async () => {
      await expect(
        controller.patchComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, 'greeting-id', {
          slot: { type: 'greeting', text: 'x' },
          style: { overrides: { fontSize: '22px' } },
        }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('rejects body that has neither slot NOR style', async () => {
      await expect(
        controller.patchComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, 'greeting-id', {}),
      ).rejects.toBeInstanceOf(BadRequestException);
    });
  });

  describe('DELETE /components/:id', () => {
    it('forwards to removeComponent', async () => {
      patchSvc.removeComponent.mockResolvedValue(makePatchResult());
      const res = await controller.removeComponent(FOUNDER, PROJECT_ID, TEMPLATE_ID, 'title-id');
      expect(res.data.newVersionId).toBe('new-version-id');
      expect(patchSvc.removeComponent).toHaveBeenCalledWith({
        projectId: PROJECT_ID,
        templateId: TEMPLATE_ID,
        componentId: 'title-id',
        founderId: FOUNDER.id,
      });
    });
  });
});
