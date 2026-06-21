import { Injectable } from '@nestjs/common';
import { FrequencyPreset, Prisma } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';
import type { BrandSocials } from '../email-sending/render-brand-footer.js';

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
  constructor(private readonly prisma: PrismaService) {}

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

    return this.toReadDto(setting);
  }
}
