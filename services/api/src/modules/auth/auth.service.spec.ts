import { Test, TestingModule } from '@nestjs/testing';
import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcryptjs';
import { AuthService } from './auth.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { MetaConversionsService } from '../meta/meta-conversions.service.js';
import { TelegramNotifierService } from '../telegram/telegram-notifier.service.js';

const FAKE_FOUNDER = {
  id: 'uuid-1',
  email: 'test@example.com',
  passwordHash: null as string | null,
  googleSub: null as string | null,
  name: 'Test User',
  avatarUrl: null as string | null,
  status: 'active' as const,
  lastLoginAt: null as Date | null,
  plan: 'trial' as const,
  planExpiresAt: null as Date | null,
  planAnniversary: null as Date | null,
  stripeCustomerId: null as string | null,
  chatFirstUiMode: true,
  createdAt: new Date('2024-01-01T00:00:00Z'),
  updatedAt: new Date('2024-01-01T00:00:00Z'),
};

function makeFounder(overrides: Partial<typeof FAKE_FOUNDER> = {}) {
  return { ...FAKE_FOUNDER, ...overrides };
}

describe('AuthService', () => {
  let service: AuthService;
  let prisma: {
    founder: {
      findUnique: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
    };
    demoLead: {
      findFirst: jest.Mock;
    };
  };
  let jwtService: { sign: jest.Mock };
  let metaConversions: { sendCompleteRegistrationEvent: jest.Mock };
  let telegram: { notifyRegistration: jest.Mock };

  beforeEach(async () => {
    prisma = {
      founder: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      demoLead: {
        findFirst: jest.fn().mockResolvedValue(null),
      },
    };

    jwtService = { sign: jest.fn().mockReturnValue('signed-token') };
    metaConversions = { sendCompleteRegistrationEvent: jest.fn().mockResolvedValue(null) };
    telegram = { notifyRegistration: jest.fn().mockResolvedValue(undefined) };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: PrismaService, useValue: prisma },
        { provide: JwtService, useValue: jwtService },
        { provide: MetaConversionsService, useValue: metaConversions },
        { provide: TelegramNotifierService, useValue: telegram },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  describe('registerWithPassword', () => {
    it('hashes the password with bcrypt cost 12 and returns accessToken + founder', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const founderRow = makeFounder({ passwordHash: 'hashed' });
      prisma.founder.create.mockResolvedValue(founderRow);

      const result = await service.registerWithPassword({
        email: 'test@example.com',
        password: 'password123',
        name: 'Test User',
      });

      expect(result.accessToken).toBe('signed-token');
      expect(result.founder).not.toHaveProperty('passwordHash');

      const createCall = (
        prisma.founder.create.mock.calls[0] as [{ data: { passwordHash: string } }]
      )[0];
      const hash = createCall.data.passwordHash;
      expect(hash).toHaveLength(60);
      expect(hash).toMatch(/^\$2[aby]\$/);
      const valid = await bcrypt.compare('password123', hash);
      expect(valid).toBe(true);
    });

    it('throws ConflictException with email_taken when email is duplicate', async () => {
      prisma.founder.findUnique.mockResolvedValue(makeFounder());

      await expect(
        service.registerWithPassword({ email: 'test@example.com', password: 'password123' }),
      ).rejects.toThrow(ConflictException);

      await expect(
        service.registerWithPassword({ email: 'test@example.com', password: 'password123' }),
      ).rejects.toThrow('email_taken');
    });

    it('fires notifyRegistration with viaDemo:true when a demoLead exists for the email', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const founderRow = makeFounder({ passwordHash: 'hashed' });
      prisma.founder.create.mockResolvedValue(founderRow);
      prisma.demoLead.findFirst.mockResolvedValue({ domain: 'acme.io' });

      await service.registerWithPassword({
        email: 'test@example.com',
        password: 'password123',
        name: 'Test User',
      });

      expect(telegram.notifyRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ viaDemo: true, demoDomain: 'acme.io' }),
      );
    });

    it('fires notifyRegistration with viaDemo:false when no demoLead exists', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const founderRow = makeFounder({ passwordHash: 'hashed' });
      prisma.founder.create.mockResolvedValue(founderRow);
      prisma.demoLead.findFirst.mockResolvedValue(null);

      await service.registerWithPassword({
        email: 'test@example.com',
        password: 'password123',
        name: 'Test User',
      });

      expect(telegram.notifyRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ viaDemo: false }),
      );
    });
  });

  describe('validatePassword', () => {
    it('returns the founder when bcrypt.compare resolves true', async () => {
      const hash = await bcrypt.hash('correctpassword', 12);
      const founderRow = makeFounder({ passwordHash: hash });
      prisma.founder.findUnique.mockResolvedValue(founderRow);

      const result = await service.validatePassword('test@example.com', 'correctpassword');
      expect(result).toEqual(founderRow);
    });

    it('returns null when password is wrong', async () => {
      const hash = await bcrypt.hash('correctpassword', 12);
      const founderRow = makeFounder({ passwordHash: hash });
      prisma.founder.findUnique.mockResolvedValue(founderRow);

      const result = await service.validatePassword('test@example.com', 'wrongpassword');
      expect(result).toBeNull();
    });

    it('returns null when passwordHash is null (google-only account)', async () => {
      const founderRow = makeFounder({ passwordHash: null });
      prisma.founder.findUnique.mockResolvedValue(founderRow);

      const result = await service.validatePassword('test@example.com', 'anypassword');
      expect(result).toBeNull();
    });

    it('returns null when founder not found', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);

      const result = await service.validatePassword('notfound@example.com', 'pass');
      expect(result).toBeNull();
    });
  });

  describe('loginOrLinkGoogle', () => {
    const profile = {
      googleSub: 'gsub-123',
      email: 'google@example.com',
      name: 'Google User',
      avatarUrl: 'https://example.com/avatar.jpg',
    };

    it('creates a new founder when none exists', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const newFounder = makeFounder({
        email: profile.email,
        googleSub: profile.googleSub,
        passwordHash: null,
      });
      prisma.founder.create.mockResolvedValue(newFounder);

      const result = await service.loginOrLinkGoogle(profile);
      const createArg = (
        prisma.founder.create.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect(createArg.data.email).toBe(profile.email);
      expect(createArg.data.googleSub).toBe(profile.googleSub);
      expect(createArg.data.passwordHash).toBeNull();
      expect(createArg.data.status).toBe('active');
      expect(result.accessToken).toBe('signed-token');
    });

    it('links googleSub to existing founder when googleSub is null', async () => {
      const existingFounder = makeFounder({ email: profile.email, googleSub: null });
      prisma.founder.findUnique.mockResolvedValue(existingFounder);
      const updatedFounder = { ...existingFounder, googleSub: profile.googleSub };
      prisma.founder.update.mockResolvedValue(updatedFounder);

      const result = await service.loginOrLinkGoogle(profile);
      const updateArg = (
        prisma.founder.update.mock.calls[0] as [
          { where: { id: string }; data: Record<string, unknown> },
        ]
      )[0];
      expect(updateArg.where.id).toBe(existingFounder.id);
      expect(updateArg.data.googleSub).toBe(profile.googleSub);
      expect(result.accessToken).toBe('signed-token');
    });

    it('throws ConflictException when founder has a different googleSub', async () => {
      const existingFounder = makeFounder({
        email: profile.email,
        googleSub: 'different-sub',
      });
      prisma.founder.findUnique.mockResolvedValue(existingFounder);

      await expect(service.loginOrLinkGoogle(profile)).rejects.toThrow(ConflictException);
      await expect(service.loginOrLinkGoogle(profile)).rejects.toThrow('google_account_mismatch');
    });

    it('fires sendCompleteRegistrationEvent and notifyRegistration on new Google founder', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const newFounder = makeFounder({
        email: profile.email,
        googleSub: profile.googleSub,
        passwordHash: null,
      });
      prisma.founder.create.mockResolvedValue(newFounder);
      prisma.demoLead.findFirst.mockResolvedValue({ domain: 'acme.io' });

      await service.loginOrLinkGoogle(profile);

      expect(metaConversions.sendCompleteRegistrationEvent).toHaveBeenCalledWith(
        expect.objectContaining({ email: newFounder.email, userId: newFounder.id }),
      );
      expect(telegram.notifyRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ viaDemo: true, demoDomain: 'acme.io' }),
      );
    });

    it('fires notifyRegistration with viaDemo:false on new Google founder without demo lead', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);
      const newFounder = makeFounder({
        email: profile.email,
        googleSub: profile.googleSub,
        passwordHash: null,
      });
      prisma.founder.create.mockResolvedValue(newFounder);
      prisma.demoLead.findFirst.mockResolvedValue(null);

      await service.loginOrLinkGoogle(profile);

      expect(telegram.notifyRegistration).toHaveBeenCalledWith(
        expect.objectContaining({ viaDemo: false }),
      );
    });

    it('does NOT fire sendCompleteRegistrationEvent or notifyRegistration on existing Google login', async () => {
      const existingFounder = makeFounder({ email: profile.email, googleSub: profile.googleSub });
      prisma.founder.findUnique.mockResolvedValue(existingFounder);
      prisma.founder.update.mockResolvedValue({ ...existingFounder, lastLoginAt: new Date() });

      await service.loginOrLinkGoogle(profile);

      expect(metaConversions.sendCompleteRegistrationEvent).not.toHaveBeenCalled();
      expect(telegram.notifyRegistration).not.toHaveBeenCalled();
    });

    it('does NOT fire sendCompleteRegistrationEvent or notifyRegistration when linking googleSub', async () => {
      const existingFounder = makeFounder({ email: profile.email, googleSub: null });
      prisma.founder.findUnique.mockResolvedValue(existingFounder);
      const updatedFounder = { ...existingFounder, googleSub: profile.googleSub };
      prisma.founder.update.mockResolvedValue(updatedFounder);

      await service.loginOrLinkGoogle(profile);

      expect(metaConversions.sendCompleteRegistrationEvent).not.toHaveBeenCalled();
      expect(telegram.notifyRegistration).not.toHaveBeenCalled();
    });
  });

  describe('issueToken', () => {
    it('signs with {sub: founder.id} and returns {accessToken, founder} without passwordHash', () => {
      const founder = makeFounder({ passwordHash: 'hash' });
      const result = service.issueToken(founder);

      expect(jwtService.sign).toHaveBeenCalledWith({ sub: founder.id });
      expect(result.accessToken).toBe('signed-token');
      expect(result.founder).not.toHaveProperty('passwordHash');
      expect(result.founder.id).toBe(founder.id);
      expect(result.founder.email).toBe(founder.email);
    });
  });

  describe('login', () => {
    it('throws UnauthorizedException for invalid credentials', async () => {
      prisma.founder.findUnique.mockResolvedValue(null);

      await expect(service.login('bad@example.com', 'bad')).rejects.toThrow(UnauthorizedException);
    });

    it('returns AuthResult and updates lastLoginAt on success', async () => {
      const hash = await bcrypt.hash('correctpassword', 12);
      const founderRow = makeFounder({ passwordHash: hash });
      prisma.founder.findUnique.mockResolvedValue(founderRow);
      prisma.founder.update.mockResolvedValue({ ...founderRow, lastLoginAt: new Date() });

      const result = await service.login('test@example.com', 'correctpassword');
      expect(result.accessToken).toBe('signed-token');
      const loginUpdateArg = (
        prisma.founder.update.mock.calls[0] as [{ data: Record<string, unknown> }]
      )[0];
      expect(loginUpdateArg.data.lastLoginAt).toBeInstanceOf(Date);
    });
  });

  describe('updateUiMode', () => {
    it('writes chatFirstUiMode and returns the founder without passwordHash', async () => {
      const founderRow = makeFounder({ passwordHash: 'hash', chatFirstUiMode: true });
      prisma.founder.update.mockResolvedValue({ ...founderRow, chatFirstUiMode: false });

      const result = await service.updateUiMode(founderRow.id, false);

      expect(prisma.founder.update).toHaveBeenCalledWith({
        where: { id: founderRow.id },
        data: { chatFirstUiMode: false },
      });
      expect(result.chatFirstUiMode).toBe(false);
      expect(result).not.toHaveProperty('passwordHash');
    });

    it('round-trips a true value', async () => {
      const founderRow = makeFounder({ chatFirstUiMode: false });
      prisma.founder.update.mockResolvedValue({ ...founderRow, chatFirstUiMode: true });

      const result = await service.updateUiMode(founderRow.id, true);

      expect(result.chatFirstUiMode).toBe(true);
    });
  });
});
