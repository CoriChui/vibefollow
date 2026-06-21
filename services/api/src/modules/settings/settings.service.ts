import { Injectable, Logger } from '@nestjs/common';
import { FrequencyPreset, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import type { BrandSocials } from '../email-sending/render-brand-footer.js';
import { TemplateGeneratorService } from '../templates/template-generator.service.js';

export interface SettingsReadDto {
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  replyTo: string | null;
  voiceInstructions: string | null;
  fromLocalPart: string;
  draftGenerationStrategy: string;
  hasAvatar: boolean;
  avatarUpdatedAt: string | null;
  // Email footer (see docs/email-footer-2026-05-27.md)
  brandLogoUrl: string | null;
  brandTagline: string | null;
  brandSocials: BrandSocials | null;
  mailingAddress: string | null;
  /** Per-project email language (lenient BCP-47). NULL ⇒ resolves to `en`. */
  language: string | null;
}

@Injectable()
export class SettingsService {
  private readonly logger = new Logger(SettingsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly templateGenerator: TemplateGeneratorService,
  ) {}

  private toReadDto(setting: {
    frequencyPreset: FrequencyPreset;
    deadlineHours: number;
    quietHoursStart: number;
    quietHoursEnd: number;
    autoSendEnabled: boolean;
    replyTo: string | null;
    voiceInstructions: string | null;
    fromLocalPart: string;
    draftGenerationStrategy: string;
    avatarData: Uint8Array | null;
    avatarUpdatedAt: Date | null;
    brandLogoUrl: string | null;
    brandTagline: string | null;
    brandSocials: Prisma.JsonValue;
    mailingAddress: string | null;
    language: string | null;
  }): SettingsReadDto {
    return {
      frequencyPreset: setting.frequencyPreset,
      deadlineHours: setting.deadlineHours,
      quietHoursStart: setting.quietHoursStart,
      quietHoursEnd: setting.quietHoursEnd,
      autoSendEnabled: setting.autoSendEnabled,
      replyTo: setting.replyTo,
      voiceInstructions: setting.voiceInstructions,
      fromLocalPart: setting.fromLocalPart,
      draftGenerationStrategy: setting.draftGenerationStrategy,
      hasAvatar: setting.avatarData !== null,
      avatarUpdatedAt: setting.avatarUpdatedAt?.toISOString() ?? null,
      brandLogoUrl: setting.brandLogoUrl,
      brandTagline: setting.brandTagline,
      brandSocials: (setting.brandSocials as BrandSocials | null) ?? null,
      mailingAddress: setting.mailingAddress,
      language: setting.language,
    };
  }

  async getForProject(projectId: string): Promise<SettingsReadDto> {
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
    });

    if (!setting) {
      // Return defaults when no row exists yet.
      return {
        frequencyPreset: FrequencyPreset.balanced,
        deadlineHours: 3,
        quietHoursStart: 22,
        quietHoursEnd: 8,
        autoSendEnabled: true,
        replyTo: null,
        voiceInstructions: null,
        fromLocalPart: 'hello',
        draftGenerationStrategy: 'cohort_with_opener',
        hasAvatar: false,
        avatarUpdatedAt: null,
        brandLogoUrl: null,
        brandTagline: null,
        brandSocials: null,
        mailingAddress: null,
        language: null,
      };
    }

    return this.toReadDto(setting);
  }

  /**
   * Effective email language for a project: the stored `setting.language`,
   * or `en` when it is null / the row does not exist yet. `en` is the
   * universal default so existing English projects are unaffected.
   */
  async resolveLanguage(projectId: string): Promise<string> {
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
      select: { language: true },
    });
    return setting?.language ?? 'en';
  }

  async updateForProject(projectId: string, dto: UpdateSettingsDto): Promise<SettingsReadDto> {
    // Footer fields use the same "string === '' → null" idiom as
    // voiceInstructions so a founder can clear a previously-set value
    // by submitting an empty string from the settings UI.
    const normalize = (value: string | null | undefined): string | null | undefined =>
      value === undefined ? undefined : value === null || value === '' ? null : value;

    // Snapshot the current language BEFORE the write so we can detect a change
    // and regenerate the default template in the new language (Task 5).
    const previousLanguage =
      dto.language !== undefined
        ? ((
            await this.prisma.setting.findUnique({
              where: { projectId },
              select: { language: true },
            })
          )?.language ?? null)
        : null;

    const updateData: Parameters<typeof this.prisma.setting.upsert>[0]['update'] = {
      ...(dto.frequencyPreset !== undefined && { frequencyPreset: dto.frequencyPreset }),
      ...(dto.deadlineHours !== undefined && { deadlineHours: dto.deadlineHours }),
      ...(dto.quietHoursStart !== undefined && { quietHoursStart: dto.quietHoursStart }),
      ...(dto.quietHoursEnd !== undefined && { quietHoursEnd: dto.quietHoursEnd }),
      ...(dto.autoSendEnabled !== undefined && { autoSendEnabled: dto.autoSendEnabled }),
      ...(dto.replyTo !== undefined && { replyTo: dto.replyTo }),
      ...(dto.voiceInstructions !== undefined && {
        voiceInstructions: dto.voiceInstructions === '' ? null : dto.voiceInstructions,
      }),
      ...(dto.fromLocalPart !== undefined && { fromLocalPart: dto.fromLocalPart }),
      ...(dto.draftGenerationStrategy !== undefined && {
        draftGenerationStrategy: dto.draftGenerationStrategy,
      }),
      ...(dto.brandLogoUrl !== undefined && { brandLogoUrl: normalize(dto.brandLogoUrl) }),
      ...(dto.brandTagline !== undefined && { brandTagline: normalize(dto.brandTagline) }),
      ...(dto.brandSocials !== undefined && {
        // Prisma's nullable JSON columns use the explicit Prisma.JsonNull
        // sentinel for "store SQL NULL" — raw `null` is rejected.
        brandSocials:
          dto.brandSocials === null ? Prisma.JsonNull : (dto.brandSocials as Prisma.InputJsonValue),
      }),
      ...(dto.mailingAddress !== undefined && { mailingAddress: normalize(dto.mailingAddress) }),
      ...(dto.language !== undefined && { language: normalize(dto.language) }),
    };

    const setting = await this.prisma.setting.upsert({
      where: { projectId },
      create: {
        projectId,
        ...(dto.frequencyPreset !== undefined && { frequencyPreset: dto.frequencyPreset }),
        ...(dto.deadlineHours !== undefined && { deadlineHours: dto.deadlineHours }),
        ...(dto.quietHoursStart !== undefined && { quietHoursStart: dto.quietHoursStart }),
        ...(dto.quietHoursEnd !== undefined && { quietHoursEnd: dto.quietHoursEnd }),
        ...(dto.autoSendEnabled !== undefined && { autoSendEnabled: dto.autoSendEnabled }),
        ...(dto.replyTo !== undefined && { replyTo: dto.replyTo }),
        ...(dto.voiceInstructions !== undefined && {
          voiceInstructions: dto.voiceInstructions === '' ? null : dto.voiceInstructions,
        }),
        ...(dto.fromLocalPart !== undefined && { fromLocalPart: dto.fromLocalPart }),
        ...(dto.draftGenerationStrategy !== undefined && {
          draftGenerationStrategy: dto.draftGenerationStrategy,
        }),
        ...(dto.brandLogoUrl !== undefined && { brandLogoUrl: normalize(dto.brandLogoUrl) }),
        ...(dto.brandTagline !== undefined && { brandTagline: normalize(dto.brandTagline) }),
        ...(dto.brandSocials !== undefined && {
          brandSocials:
            dto.brandSocials === null
              ? Prisma.JsonNull
              : (dto.brandSocials as Prisma.InputJsonValue),
        }),
        ...(dto.mailingAddress !== undefined && {
          mailingAddress: normalize(dto.mailingAddress),
        }),
        ...(dto.language !== undefined && { language: normalize(dto.language) }),
      },
      update: updateData,
    });

    // When the founder changes the language to a different non-null value,
    // regenerate the default template so the stored greeting / preheader /
    // subject components are rebuilt in the new language (Task 5). No-op when
    // the language is unchanged, cleared to null, or was never touched.
    const newLanguage = setting.language;
    const languageChanged =
      dto.language !== undefined && newLanguage !== null && newLanguage !== previousLanguage;
    if (languageChanged) {
      // Awaited (not fire-and-forget) so a regeneration failure never leaves a
      // floating promise. The regeneration is best-effort — a failure here must
      // not fail the settings save, so it is isolated and logged.
      try {
        const result = await this.templateGenerator.regenerateDefaultForProject(projectId);
        this.logger.log(
          { projectId, language: newLanguage, templateIds: result.templateIds },
          'default template regenerated after language change',
        );
      } catch (err) {
        this.logger.error(
          { projectId, language: newLanguage, err: String(err) },
          'default template regeneration after language change failed — the saved ' +
            'language still applies to new drafts; re-run template regeneration to refresh',
        );
      }
    }

    return this.toReadDto(setting);
  }
}
