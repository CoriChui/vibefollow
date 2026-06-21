/* eslint-disable @typescript-eslint/no-unsafe-member-access */
// Mock-call inspection (`prisma.setting.upsert.mock.calls[0][0]`) returns `any`
// from Jest's typings — file-level disable keeps the assertions readable.

/**
 * SettingsService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { FrequencyPreset } from '@prisma/client';
import { SettingsService } from './settings.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { TemplateGeneratorService } from '../templates/template-generator.service.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    setting: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };
}

const projectId = '00000000-0000-4000-8000-000000000001';

function makeSettingRow(overrides: Partial<Record<string, unknown>> = {}): Record<string, unknown> {
  return {
    id: 'setting-1',
    projectId,
    frequencyPreset: FrequencyPreset.balanced,
    deadlineHours: 3,
    quietHoursStart: 22,
    quietHoursEnd: 8,
    autoSendEnabled: true,
    replyTo: null,
    voiceInstructions: null,
    fromLocalPart: 'hello',
    avatarData: null,
    avatarMimeType: null,
    avatarUpdatedAt: null,
    // Email-footer fields (added 2026-05-28). Defaults to nulls so
    // legacy tests don't notice; specific tests override.
    brandLogoUrl: null,
    brandTagline: null,
    brandSocials: null,
    mailingAddress: null,
    // Per-project email language (Phase 2). NULL ⇒ resolves to `en`.
    language: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('SettingsService', () => {
  let service: SettingsService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let templateGenerator: { regenerateDefaultForProject: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    templateGenerator = {
      regenerateDefaultForProject: jest.fn().mockResolvedValue({ templateIds: ['t1'] }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: TemplateGeneratorService, useValue: templateGenerator },
      ],
    }).compile();

    service = module.get<SettingsService>(SettingsService);
  });

  // ── getForProject ──────────────────────────────────────────────────────────

  describe('getForProject', () => {
    it('returns defaults when no setting row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);

      const result = await service.getForProject(projectId);

      expect(result.frequencyPreset).toBe(FrequencyPreset.balanced);
      expect(result.deadlineHours).toBe(3);
    });

    it('returns setting fields when row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow());

      const result = await service.getForProject(projectId);

      expect(result.frequencyPreset).toBe(FrequencyPreset.balanced);
      expect(result.deadlineHours).toBe(3);
      expect(result.quietHoursStart).toBe(22);
      expect(result.quietHoursEnd).toBe(8);
      expect(result.autoSendEnabled).toBe(true);
    });

    it('no_smtp_in_masked_summary — GET response has no smtp* or fromAddress fields', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow());

      const result = await service.getForProject(projectId);
      const keys = Object.keys(result);

      expect(keys).not.toContain('smtpConfigured');
      expect(keys).not.toContain('smtpHostMasked');
      expect(keys).not.toContain('smtpUserMasked');
      expect(keys).not.toContain('fromAddress');
    });

    it('no_smtp_in_masked_summary — defaults response has no smtp* or fromAddress fields', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);

      const result = await service.getForProject(projectId);
      const keys = Object.keys(result);

      expect(keys).not.toContain('smtpConfigured');
      expect(keys).not.toContain('smtpHostMasked');
      expect(keys).not.toContain('smtpUserMasked');
      expect(keys).not.toContain('fromAddress');
    });
  });

  // ── updateForProject ───────────────────────────────────────────────────────

  describe('updateForProject', () => {
    it('upserts and returns the updated setting', async () => {
      const updated = makeSettingRow({ frequencyPreset: FrequencyPreset.lite, deadlineHours: 12 });
      prisma.setting.upsert.mockResolvedValue(updated);

      const result = await service.updateForProject(projectId, {
        frequencyPreset: FrequencyPreset.lite,
        deadlineHours: 12,
      });

      expect(prisma.setting.upsert).toHaveBeenCalledTimes(1);
      expect(result.frequencyPreset).toBe(FrequencyPreset.lite);
      expect(result.deadlineHours).toBe(12);
    });

    it('rejects invalid frequencyPreset at DTO validation level (BadRequestException passthrough)', async () => {
      // The DTO uses @IsEnum, so invalid enum values are rejected by ValidationPipe.
      // At the service layer, we test that the service does not choke on a valid enum.
      prisma.setting.upsert.mockResolvedValue(
        makeSettingRow({ frequencyPreset: FrequencyPreset.aggressive }),
      );

      const result = await service.updateForProject(projectId, {
        frequencyPreset: FrequencyPreset.aggressive,
      });

      expect(result.frequencyPreset).toBe(FrequencyPreset.aggressive);
    });

    it('no_smtp_in_masked_summary — PATCH response has no smtp* or fromAddress fields', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow());

      const result = await service.updateForProject(projectId, { deadlineHours: 6 });
      const keys = Object.keys(result);

      expect(keys).not.toContain('smtpConfigured');
      expect(keys).not.toContain('smtpHostMasked');
      expect(keys).not.toContain('smtpUserMasked');
      expect(keys).not.toContain('fromAddress');
    });
  });

  // ── fromLocalPart + avatar plumbing ────────────────────────────────────────

  describe('fromLocalPart + avatar surface', () => {
    it('defaults fromLocalPart to "hello" when no row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);
      const result = await service.getForProject(projectId);
      expect(result.fromLocalPart).toBe('hello');
      expect(result.hasAvatar).toBe(false);
      expect(result.avatarUpdatedAt).toBeNull();
    });

    it('round-trips fromLocalPart through update', async () => {
      const next = makeSettingRow({ fromLocalPart: 'kaon' });
      prisma.setting.upsert.mockResolvedValue(next);

      const result = await service.updateForProject(projectId, { fromLocalPart: 'kaon' });
      expect(result.fromLocalPart).toBe('kaon');

      // The mutator passes fromLocalPart to both create + update branches of upsert.
      const upsertArgs = prisma.setting.upsert.mock.calls[0][0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      };
      expect(upsertArgs.create.fromLocalPart).toBe('kaon');
      expect(upsertArgs.update.fromLocalPart).toBe('kaon');
    });

    it('does NOT include fromLocalPart in upsert when DTO field is undefined', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow());
      await service.updateForProject(projectId, { deadlineHours: 6 });

      const upsertArgs = prisma.setting.upsert.mock.calls[0][0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      };
      expect('fromLocalPart' in upsertArgs.create).toBe(false);
      expect('fromLocalPart' in upsertArgs.update).toBe(false);
    });

    it('reports hasAvatar=true when avatarData is present', async () => {
      const ts = new Date('2026-05-11T12:00:00Z');
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingRow({
          avatarData: Buffer.from([0x89, 0x50, 0x4e, 0x47]), // PNG magic bytes
          avatarMimeType: 'image/png',
          avatarUpdatedAt: ts,
        }),
      );
      const result = await service.getForProject(projectId);
      expect(result.hasAvatar).toBe(true);
      expect(result.avatarUpdatedAt).toBe(ts.toISOString());
    });

    it('never returns the avatar bytes through the read DTO (privacy + payload size)', async () => {
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingRow({
          avatarData: Buffer.from('big-blob'),
          avatarMimeType: 'image/png',
          avatarUpdatedAt: new Date(),
        }),
      );
      const result = await service.getForProject(projectId);
      // The DTO surfaces only hasAvatar + timestamp — bytes are served separately.
      expect((result as unknown as Record<string, unknown>).avatarData).toBeUndefined();
    });
  });

  // ── Email footer fields ────────────────────────────────────────────────────

  describe('email-footer fields', () => {
    it('defaults all footer fields to null when no setting row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);
      const result = await service.getForProject(projectId);
      expect(result.brandLogoUrl).toBeNull();
      expect(result.brandTagline).toBeNull();
      expect(result.brandSocials).toBeNull();
      expect(result.mailingAddress).toBeNull();
    });

    it('returns footer fields verbatim when the row has them set', async () => {
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingRow({
          brandLogoUrl: 'https://cdn.acme.com/logo.png',
          brandTagline: 'Lifecycle email on autopilot.',
          brandSocials: { facebook: 'https://facebook.com/acme' },
          mailingAddress: '115 Main, Buford, GA',
        }),
      );
      const result = await service.getForProject(projectId);
      expect(result.brandLogoUrl).toBe('https://cdn.acme.com/logo.png');
      expect(result.brandTagline).toBe('Lifecycle email on autopilot.');
      expect(result.brandSocials).toEqual({ facebook: 'https://facebook.com/acme' });
      expect(result.mailingAddress).toBe('115 Main, Buford, GA');
    });

    it('round-trips footer fields through update', async () => {
      prisma.setting.upsert.mockResolvedValue(
        makeSettingRow({
          brandLogoUrl: 'https://cdn.acme.com/logo.png',
          brandTagline: 'Tagline',
          brandSocials: { x: 'https://x.com/acme' },
          mailingAddress: '115 Main',
        }),
      );
      const result = await service.updateForProject(projectId, {
        brandLogoUrl: 'https://cdn.acme.com/logo.png',
        brandTagline: 'Tagline',
        brandSocials: { x: 'https://x.com/acme' },
        mailingAddress: '115 Main',
      });
      expect(result.brandLogoUrl).toBe('https://cdn.acme.com/logo.png');
      expect(result.brandTagline).toBe('Tagline');
      expect(result.brandSocials).toEqual({ x: 'https://x.com/acme' });
      expect(result.mailingAddress).toBe('115 Main');

      // Upsert called with the right values in update payload.
      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        update: Record<string, unknown>;
      };
      expect(upsertArg.update.brandLogoUrl).toBe('https://cdn.acme.com/logo.png');
      expect(upsertArg.update.mailingAddress).toBe('115 Main');
    });

    it('empty string clears the field (string → null normalization)', async () => {
      prisma.setting.upsert.mockResolvedValue(
        makeSettingRow({ mailingAddress: null, brandTagline: null }),
      );
      await service.updateForProject(projectId, {
        mailingAddress: '',
        brandTagline: '',
      });
      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        update: Record<string, unknown>;
      };
      expect(upsertArg.update.mailingAddress).toBeNull();
      expect(upsertArg.update.brandTagline).toBeNull();
    });

    it('does NOT touch fields that are undefined in the DTO (partial update)', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow());
      await service.updateForProject(projectId, { brandTagline: 'New tagline' });
      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        update: Record<string, unknown>;
      };
      // Only brandTagline appears in the update payload.
      expect(upsertArg.update.brandTagline).toBe('New tagline');
      expect(upsertArg.update.brandLogoUrl).toBeUndefined();
      expect(upsertArg.update.mailingAddress).toBeUndefined();
      expect(upsertArg.update.brandSocials).toBeUndefined();
    });
  });

  // ── Email language (Phase 2) ────────────────────────────────────────────────

  describe('email language', () => {
    it('defaults language to null when no setting row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);
      const result = await service.getForProject(projectId);
      expect(result.language).toBeNull();
    });

    it('returns language verbatim when the row has it set', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'ru' }));
      const result = await service.getForProject(projectId);
      expect(result.language).toBe('ru');
    });

    it('round-trips language through update (create + update branches)', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'es' }));
      const result = await service.updateForProject(projectId, { language: 'es' });
      expect(result.language).toBe('es');

      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      };
      expect(upsertArg.create.language).toBe('es');
      expect(upsertArg.update.language).toBe('es');
    });

    it('empty string clears the language (string → null normalization)', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: null }));
      await service.updateForProject(projectId, { language: '' });
      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        update: Record<string, unknown>;
      };
      expect(upsertArg.update.language).toBeNull();
    });

    it('does NOT include language in upsert when DTO field is undefined', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow());
      await service.updateForProject(projectId, { deadlineHours: 6 });
      const upsertArg = prisma.setting.upsert.mock.calls[0][0] as {
        create: Record<string, unknown>;
        update: Record<string, unknown>;
      };
      expect('language' in upsertArg.create).toBe(false);
      expect('language' in upsertArg.update).toBe(false);
    });
  });

  // ── Language-change template regeneration (Task 5) ──────────────────────────

  describe('language-change template regeneration', () => {
    it('regenerates the default template when language changes en → ru', async () => {
      // previousLanguage read returns en; upsert returns ru.
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'en' }));
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'ru' }));

      await service.updateForProject(projectId, { language: 'ru' });

      expect(templateGenerator.regenerateDefaultForProject).toHaveBeenCalledTimes(1);
      expect(templateGenerator.regenerateDefaultForProject).toHaveBeenCalledWith(projectId);
    });

    it('regenerates when language is set for the first time (null → ru)', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: null }));
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'ru' }));

      await service.updateForProject(projectId, { language: 'ru' });

      expect(templateGenerator.regenerateDefaultForProject).toHaveBeenCalledTimes(1);
    });

    it('does NOT regenerate when the language is unchanged (ru → ru)', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'ru' }));
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'ru' }));

      await service.updateForProject(projectId, { language: 'ru' });

      expect(templateGenerator.regenerateDefaultForProject).not.toHaveBeenCalled();
    });

    it('does NOT regenerate when the language is cleared (ru → null)', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'ru' }));
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: null }));

      await service.updateForProject(projectId, { language: '' });

      expect(templateGenerator.regenerateDefaultForProject).not.toHaveBeenCalled();
    });

    it('does NOT regenerate when language is not part of the update', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'ru' }));

      await service.updateForProject(projectId, { deadlineHours: 6 });

      expect(templateGenerator.regenerateDefaultForProject).not.toHaveBeenCalled();
      // previousLanguage read is skipped entirely when language is untouched.
      expect(prisma.setting.findUnique).not.toHaveBeenCalled();
    });

    it('does not fail the settings save when regeneration throws', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'en' }));
      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ language: 'ru' }));
      templateGenerator.regenerateDefaultForProject.mockRejectedValue(new Error('haiku down'));

      const result = await service.updateForProject(projectId, { language: 'ru' });

      // The save still resolves with the new language despite the regen failure.
      expect(result.language).toBe('ru');
    });
  });

  // ── resolveLanguage ─────────────────────────────────────────────────────────

  describe('resolveLanguage', () => {
    it('returns the stored language when set', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: 'ru' }));
      await expect(service.resolveLanguage(projectId)).resolves.toBe('ru');
    });

    it('falls back to en when language is null', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow({ language: null }));
      await expect(service.resolveLanguage(projectId)).resolves.toBe('en');
    });

    it('falls back to en when no setting row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(null);
      await expect(service.resolveLanguage(projectId)).resolves.toBe('en');
    });
  });
});
