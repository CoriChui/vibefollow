import { Injectable } from '@nestjs/common';
import { FrequencyPreset } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';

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
      };
    }

    return this.toReadDto(setting);
  }

  async updateForProject(projectId: string, dto: UpdateSettingsDto): Promise<SettingsReadDto> {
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
      },
      update: updateData,
    });

    return this.toReadDto(setting);
  }
}
