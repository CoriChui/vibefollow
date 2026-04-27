import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ApiKeyStatus } from '@prisma/client';
import { ApiKeyService } from './api-key.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { hashApiKey } from './crypto/api-key-hash.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_API_KEY_ID = '00000000-0000-4000-8000-000000000002';

describe('ApiKeyService', () => {
  let service: ApiKeyService;
  let prisma: {
    apiKey: {
      create: jest.Mock;
      findMany: jest.Mock;
      findUnique: jest.Mock;
      updateMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prisma = {
      apiKey: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        updateMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [ApiKeyService, { provide: PrismaService, useValue: prisma }],
    }).compile();

    service = module.get<ApiKeyService>(ApiKeyService);
  });

  // ── issue ─────────────────────────────────────────────────────────────────

  describe('issue', () => {
    it('returns an sk_-prefixed key of total length 35 (sk_ + 32 chars)', async () => {
      prisma.apiKey.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: FAKE_API_KEY_ID,
          projectId: FAKE_PROJECT_ID,
          name: data['name'],
          keyHash: data['keyHash'],
          last4: data['last4'],
          status: ApiKeyStatus.active,
          createdAt: new Date(),
          revokedAt: null,
        }),
      );

      const result = await service.issue(FAKE_PROJECT_ID, { name: 'Test Key' });

      expect(result.plaintext).toMatch(/^sk_/);
      expect(result.plaintext).toHaveLength(35);
      expect(result.status).toBe(ApiKeyStatus.active);
      expect(result.last4).toBe(result.plaintext.slice(-4));
      expect(result.id).toBe(FAKE_API_KEY_ID);
      expect(result.name).toBe('Test Key');
      expect(result.createdAt).toBeInstanceOf(Date);
    });

    it('stores keyHash = sha256(plaintext) and never stores the plaintext', async () => {
      let capturedData: Record<string, unknown> = {};
      prisma.apiKey.create.mockImplementation(({ data }: { data: Record<string, unknown> }) => {
        capturedData = data;
        return Promise.resolve({
          id: FAKE_API_KEY_ID,
          projectId: FAKE_PROJECT_ID,
          name: data['name'],
          keyHash: data['keyHash'],
          last4: data['last4'],
          status: ApiKeyStatus.active,
          createdAt: new Date(),
          revokedAt: null,
        });
      });

      const result = await service.issue(FAKE_PROJECT_ID, { name: 'Key' });

      // keyHash must equal sha256(plaintext)
      expect(capturedData['keyHash']).toBe(hashApiKey(result.plaintext));
      // plaintext must NOT be in the persisted data
      expect(Object.values(capturedData)).not.toContain(result.plaintext);
    });

    it('produces DIFFERENT plaintext keys on two consecutive calls', async () => {
      prisma.apiKey.create.mockImplementation(({ data }: { data: Record<string, unknown> }) =>
        Promise.resolve({
          id: FAKE_API_KEY_ID,
          projectId: FAKE_PROJECT_ID,
          name: data['name'],
          keyHash: data['keyHash'],
          last4: data['last4'],
          status: ApiKeyStatus.active,
          createdAt: new Date(),
          revokedAt: null,
        }),
      );

      const first = await service.issue(FAKE_PROJECT_ID, { name: 'Key 1' });
      const second = await service.issue(FAKE_PROJECT_ID, { name: 'Key 2' });

      expect(first.plaintext).not.toBe(second.plaintext);
    });
  });

  // ── listForProject ────────────────────────────────────────────────────────

  describe('listForProject', () => {
    it('calls findMany with projectId in where clause', async () => {
      prisma.apiKey.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID);

      expect(prisma.apiKey.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ where: { projectId: FAKE_PROJECT_ID } }),
      );
    });

    it('select clause excludes keyHash', async () => {
      prisma.apiKey.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID);

      const call = prisma.apiKey.findMany.mock.calls[0] as [{ select: Record<string, unknown> }];
      const select = call[0].select;
      expect(select).not.toHaveProperty('keyHash');
      // Confirm required fields are present
      expect(select).toHaveProperty('id', true);
      expect(select).toHaveProperty('name', true);
      expect(select).toHaveProperty('last4', true);
      expect(select).toHaveProperty('status', true);
      expect(select).toHaveProperty('createdAt', true);
      expect(select).toHaveProperty('revokedAt', true);
    });
  });

  // ── revoke ────────────────────────────────────────────────────────────────

  describe('revoke', () => {
    it('calls updateMany with where: { id: apiKeyId, projectId }', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });

      await service.revoke(FAKE_PROJECT_ID, FAKE_API_KEY_ID);

      expect(prisma.apiKey.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: FAKE_API_KEY_ID, projectId: FAKE_PROJECT_ID },
        }),
      );
    });

    it('throws NotFoundException with code api_key_not_found when count is 0', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });

      await expect(service.revoke(FAKE_PROJECT_ID, FAKE_API_KEY_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('NotFoundException response includes errors array with code api_key_not_found', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 0 });

      const errorsMatch: unknown = expect.arrayContaining([
        expect.objectContaining({ code: 'api_key_not_found' }),
      ]);
      await expect(service.revoke(FAKE_PROJECT_ID, FAKE_API_KEY_ID)).rejects.toMatchObject({
        response: { errors: errorsMatch },
      });
    });

    it('is idempotent — calling twice still resolves when count >= 1', async () => {
      prisma.apiKey.updateMany.mockResolvedValue({ count: 1 });

      await expect(service.revoke(FAKE_PROJECT_ID, FAKE_API_KEY_ID)).resolves.toBeUndefined();
      await expect(service.revoke(FAKE_PROJECT_ID, FAKE_API_KEY_ID)).resolves.toBeUndefined();
    });
  });

  // ── resolveByPlaintext ────────────────────────────────────────────────────

  describe('resolveByPlaintext', () => {
    const FAKE_PROJECT = {
      id: FAKE_PROJECT_ID,
      founderId: '00000000-0000-4000-8000-000000000003',
      name: 'Test Project',
      timezone: 'UTC',
      status: 'active' as const,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    it('returns { apiKey, project } when key is active', async () => {
      const plaintext = 'sk_' + 'A'.repeat(32);
      const keyHash = hashApiKey(plaintext);

      const fakeApiKey = {
        id: FAKE_API_KEY_ID,
        projectId: FAKE_PROJECT_ID,
        name: 'Key',
        keyHash,
        last4: plaintext.slice(-4),
        status: ApiKeyStatus.active,
        createdAt: new Date(),
        revokedAt: null,
        project: FAKE_PROJECT,
      };

      prisma.apiKey.findUnique.mockResolvedValue(fakeApiKey);

      const result = await service.resolveByPlaintext(plaintext);

      expect(result).not.toBeNull();
      expect(result?.apiKey.id).toBe(FAKE_API_KEY_ID);
      expect(result?.project.id).toBe(FAKE_PROJECT_ID);
    });

    it('returns null when key has status revoked', async () => {
      const plaintext = 'sk_' + 'B'.repeat(32);
      const keyHash = hashApiKey(plaintext);

      prisma.apiKey.findUnique.mockResolvedValue({
        id: FAKE_API_KEY_ID,
        projectId: FAKE_PROJECT_ID,
        name: 'Key',
        keyHash,
        last4: plaintext.slice(-4),
        status: ApiKeyStatus.revoked,
        createdAt: new Date(),
        revokedAt: new Date(),
        project: FAKE_PROJECT,
      });

      const result = await service.resolveByPlaintext(plaintext);

      expect(result).toBeNull();
    });

    it('returns null when key is not found', async () => {
      prisma.apiKey.findUnique.mockResolvedValue(null);

      const result = await service.resolveByPlaintext('sk_' + 'C'.repeat(32));

      expect(result).toBeNull();
    });
  });
});
