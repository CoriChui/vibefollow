import { Injectable } from '@nestjs/common';
import { FrequencyPreset } from '@prisma/client';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';
import { UpdateSettingsDto } from './dto/update-settings.dto.js';

export interface SmtpCredentials {
  host: string;
  port: number;
  user: string;
  pass: string;
  secure: boolean;
}

export interface SettingsReadDto {
  frequencyPreset: FrequencyPreset;
  deadlineHours: number;
  quietHoursStart: number;
  quietHoursEnd: number;
  autoSendEnabled: boolean;
  fromAddress: string | null;
  replyTo: string | null;
  smtpConfigured: boolean;
  smtpHostMasked?: string;
  smtpUserMasked?: string;
}

// maskSmtpHost and maskSmtpUser removed in migration 0013 (smtp_credentials_encrypted dropped).
// Full cleanup happens in task autopilot-gate-and-settings-cleanup.

@Injectable()
export class SettingsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
  ) {}

  private toReadDto(setting: {
    frequencyPreset: FrequencyPreset;
    deadlineHours: number;
    quietHoursStart: number;
    quietHoursEnd: number;
    autoSendEnabled: boolean;
    replyTo: string | null;
  }): SettingsReadDto {
    // smtp_credentials_encrypted and from_address were removed in migration 0013.
    // Full settings cleanup happens in task autopilot-gate-and-settings-cleanup.
    const smtpConfigured = false;

    const result: SettingsReadDto = {
      frequencyPreset: setting.frequencyPreset,
      deadlineHours: setting.deadlineHours,
      quietHoursStart: setting.quietHoursStart,
      quietHoursEnd: setting.quietHoursEnd,
      autoSendEnabled: setting.autoSendEnabled,
      fromAddress: null,
      replyTo: setting.replyTo,
      smtpConfigured,
    };

    return result;
  }

  async getForProject(projectId: string): Promise<SettingsReadDto> {
    const setting = await this.prisma.setting.findUnique({
      where: { projectId },
    });

    if (!setting) {
      // Return defaults when no row exists yet
      return {
        frequencyPreset: FrequencyPreset.balanced,
        deadlineHours: 3,
        quietHoursStart: 22,
        quietHoursEnd: 8,
        autoSendEnabled: true,
        fromAddress: null,
        replyTo: null,
        smtpConfigured: false,
      };
    }

    return this.toReadDto(setting);
  }

  async updateForProject(projectId: string, dto: UpdateSettingsDto): Promise<SettingsReadDto> {
    // smtp_credentials_encrypted and from_address removed in migration 0013.
    // Full cleanup (SmtpDto, SMTP write paths) is done in task autopilot-gate-and-settings-cleanup.

    const updateData: Parameters<typeof this.prisma.setting.upsert>[0]['update'] = {
      ...(dto.frequencyPreset !== undefined && { frequencyPreset: dto.frequencyPreset }),
      ...(dto.deadlineHours !== undefined && { deadlineHours: dto.deadlineHours }),
      ...(dto.quietHoursStart !== undefined && { quietHoursStart: dto.quietHoursStart }),
      ...(dto.quietHoursEnd !== undefined && { quietHoursEnd: dto.quietHoursEnd }),
      ...(dto.autoSendEnabled !== undefined && { autoSendEnabled: dto.autoSendEnabled }),
      ...(dto.replyTo !== undefined && { replyTo: dto.replyTo }),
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
      },
      update: updateData,
    });

    return this.toReadDto(setting);
  }
}
