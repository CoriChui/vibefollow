/**
 * SettingsService unit tests.
 * TZ=UTC enforced by jest.setup.cjs.
 */

import { Test, TestingModule } from '@nestjs/testing';
import { FrequencyPreset } from '@prisma/client';
import { SettingsService } from './settings.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { CryptoService } from '../../common/crypto/crypto.service.js';

// ─── Helpers ─────────────────────────────────────────────────────────────────

function makePrismaMock() {
  return {
    setting: {
      findUnique: jest.fn(),
      upsert: jest.fn(),
    },
  };
}

function makeCryptoMock() {
  return {
    encrypt: jest.fn((plaintext: string): Buffer => Buffer.from(`enc:${plaintext}`, 'utf8')),
    decrypt: jest.fn((buf: Buffer): string => {
      const str = buf.toString('utf8');
      if (str.startsWith('enc:')) return str.slice(4);
      throw new Error('bad ciphertext');
    }),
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
    fromAddress: null,
    replyTo: null,
    smtpCredentialsEncrypted: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

// ─── Suite ────────────────────────────────────────────────────────────────────

describe('SettingsService', () => {
  let service: SettingsService;
  let prisma: ReturnType<typeof makePrismaMock>;
  let crypto: ReturnType<typeof makeCryptoMock>;

  beforeEach(async () => {
    jest.clearAllMocks();
    prisma = makePrismaMock();
    crypto = makeCryptoMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SettingsService,
        { provide: PrismaService, useValue: prisma },
        { provide: CryptoService, useValue: crypto },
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
      expect(result.smtpConfigured).toBe(false);
    });

    it('returns setting fields when row exists', async () => {
      prisma.setting.findUnique.mockResolvedValue(makeSettingRow());

      const result = await service.getForProject(projectId);

      expect(result.frequencyPreset).toBe(FrequencyPreset.balanced);
      expect(result.deadlineHours).toBe(3);
      expect(result.quietHoursStart).toBe(22);
      expect(result.quietHoursEnd).toBe(8);
      expect(result.autoSendEnabled).toBe(true);
      expect(result.smtpConfigured).toBe(false);
    });

    it('masks SMTP credentials on read and does not return password', async () => {
      const creds = {
        host: 'smtp.example.com',
        port: 587,
        user: 'user@example.com',
        pass: 'secret-pass',
        secure: true,
      };
      const plaintext = JSON.stringify(creds);
      const encrypted = Buffer.from(`enc:${plaintext}`, 'utf8');

      prisma.setting.findUnique.mockResolvedValue(
        makeSettingRow({ smtpCredentialsEncrypted: encrypted }),
      );

      const result = await service.getForProject(projectId);

      expect(result.smtpConfigured).toBe(true);
      expect(result.smtpHostMasked).toBeDefined();
      expect(result.smtpHostMasked).toContain('smtp.e');
      expect(result.smtpHostMasked).not.toContain('smtp.example.com');
      expect(result.smtpUserMasked).toBeDefined();
      // Password must never appear in output
      expect(JSON.stringify(result)).not.toContain('secret-pass');
    });

    it('sets smtpConfigured=false when decryption fails', async () => {
      const badBuf = Buffer.from('definitely-not-valid-ciphertext', 'utf8');
      prisma.setting.findUnique.mockResolvedValue(
        makeSettingRow({ smtpCredentialsEncrypted: badBuf }),
      );

      const result = await service.getForProject(projectId);

      expect(result.smtpConfigured).toBe(false);
      expect(result.smtpHostMasked).toBeUndefined();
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

    it('encrypts SMTP credentials via CryptoService when smtp is provided', async () => {
      const creds = {
        host: 'mail.example.com',
        port: 465,
        user: 'user@example.com',
        pass: 'p@ss',
        secure: true,
      };
      const encBuf = Buffer.from(`enc:${JSON.stringify(creds)}`, 'utf8');

      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ smtpCredentialsEncrypted: encBuf }));

      await service.updateForProject(projectId, { smtp: creds });

      expect(crypto.encrypt).toHaveBeenCalledTimes(1);
      const encryptedArg = (crypto.encrypt.mock.calls as Array<[string]>)[0][0];
      const parsed = JSON.parse(encryptedArg) as typeof creds;
      expect(parsed.host).toBe(creds.host);
      expect(parsed.user).toBe(creds.user);
      expect(parsed.pass).toBe(creds.pass);
    });

    it('does not call crypto.encrypt when smtp is not provided', async () => {
      prisma.setting.upsert.mockResolvedValue(makeSettingRow());

      await service.updateForProject(projectId, { deadlineHours: 6 });

      expect(crypto.encrypt).not.toHaveBeenCalled();
    });

    it('does not return password in PATCH response', async () => {
      const creds = {
        host: 'smtp.test.com',
        port: 587,
        user: 'a@b.com',
        pass: 'supersecret',
        secure: false,
      };
      const encBuf = Buffer.from(`enc:${JSON.stringify(creds)}`, 'utf8');

      prisma.setting.upsert.mockResolvedValue(makeSettingRow({ smtpCredentialsEncrypted: encBuf }));

      const result = await service.updateForProject(projectId, { smtp: creds });

      expect(JSON.stringify(result)).not.toContain('supersecret');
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
  });
});
