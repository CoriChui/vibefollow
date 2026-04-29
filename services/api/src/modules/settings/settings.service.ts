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

function maskSmtpHost(host: string): string {
  // Show first 6 chars then ****
  const prefix = host.slice(0, 6);
  return `${prefix}****`;
}

function maskSmtpUser(user: string): string {
  const prefix = user.slice(0, 3);
  return `${prefix}****`;
}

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
    fromAddress: string | null;
    replyTo: string | null;
    smtpCredentialsEncrypted: Uint8Array | null;
  }): SettingsReadDto {
    let smtpConfigured = false;
    let smtpHostMasked: string | undefined;
    let smtpUserMasked: string | undefined;

    if (setting.smtpCredentialsEncrypted) {
      try {
        const buf = Buffer.isBuffer(setting.smtpCredentialsEncrypted)
          ? setting.smtpCredentialsEncrypted
          : Buffer.from(setting.smtpCredentialsEncrypted);
        const json = this.crypto.decrypt(buf);
        const creds = JSON.parse(json) as SmtpCredentials;
        smtpConfigured = true;
        smtpHostMasked = maskSmtpHost(creds.host);
        smtpUserMasked = maskSmtpUser(creds.user);
      } catch {
        // Decryption failed — treat as not configured
        smtpConfigured = false;
      }
    }

    const result: SettingsReadDto = {
      frequencyPreset: setting.frequencyPreset,
      deadlineHours: setting.deadlineHours,
      quietHoursStart: setting.quietHoursStart,
      quietHoursEnd: setting.quietHoursEnd,
      autoSendEnabled: setting.autoSendEnabled,
      fromAddress: setting.fromAddress,
      replyTo: setting.replyTo,
      smtpConfigured,
    };

    if (smtpHostMasked !== undefined) {
      result.smtpHostMasked = smtpHostMasked;
    }
    if (smtpUserMasked !== undefined) {
      result.smtpUserMasked = smtpUserMasked;
    }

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
    let smtpCredentialsEncrypted: Buffer | undefined;

    if (dto.smtp) {
      const json = JSON.stringify({
        host: dto.smtp.host,
        port: dto.smtp.port,
        user: dto.smtp.user,
        pass: dto.smtp.pass,
        secure: dto.smtp.secure,
      });
      smtpCredentialsEncrypted = this.crypto.encrypt(json);
    }

    const updateData: Parameters<typeof this.prisma.setting.upsert>[0]['update'] = {
      ...(dto.frequencyPreset !== undefined && { frequencyPreset: dto.frequencyPreset }),
      ...(dto.deadlineHours !== undefined && { deadlineHours: dto.deadlineHours }),
      ...(dto.quietHoursStart !== undefined && { quietHoursStart: dto.quietHoursStart }),
      ...(dto.quietHoursEnd !== undefined && { quietHoursEnd: dto.quietHoursEnd }),
      ...(dto.autoSendEnabled !== undefined && { autoSendEnabled: dto.autoSendEnabled }),
      ...(dto.fromAddress !== undefined && { fromAddress: dto.fromAddress }),
      ...(dto.replyTo !== undefined && { replyTo: dto.replyTo }),
      ...(smtpCredentialsEncrypted !== undefined && { smtpCredentialsEncrypted }),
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
        ...(dto.fromAddress !== undefined && { fromAddress: dto.fromAddress }),
        ...(dto.replyTo !== undefined && { replyTo: dto.replyTo }),
        ...(smtpCredentialsEncrypted !== undefined && { smtpCredentialsEncrypted }),
      },
      update: updateData,
    });

    return this.toReadDto(setting);
  }
}
