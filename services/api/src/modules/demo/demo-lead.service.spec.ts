import { Test } from '@nestjs/testing';
import { DemoLeadService } from './demo-lead.service.js';
import { PrismaService } from '../../database/prisma.service.js';

describe('DemoLeadService', () => {
  let service: DemoLeadService;
  let mockPrisma: {
    demoLead: { create: jest.Mock; findUnique: jest.Mock };
    demoRun: { create: jest.Mock };
  };

  beforeEach(async () => {
    mockPrisma = {
      demoLead: { create: jest.fn(), findUnique: jest.fn() },
      demoRun: { create: jest.fn() },
    };

    const module = await Test.createTestingModule({
      providers: [DemoLeadService, { provide: PrismaService, useValue: mockPrisma }],
    }).compile();

    service = module.get(DemoLeadService);
  });

  describe('createLead', () => {
    it('calls prisma.demoLead.create with email, name, domain, utm when all provided', async () => {
      mockPrisma.demoLead.create.mockResolvedValue({ id: 'lead-id-1' });
      const result = await service.createLead({
        email: 'test@example.com',
        name: 'Konstantin',
        domain: 'example.com',
        utm: { source: 'google' },
      });
      expect(result).toEqual({ id: 'lead-id-1' });
      expect(mockPrisma.demoLead.create).toHaveBeenCalledWith({
        data: {
          email: 'test@example.com',
          name: 'Konstantin',
          domain: 'example.com',
          utm: { source: 'google' },
        },
        select: { id: true },
      });
    });

    it('passes email: null and name: null when both are omitted', async () => {
      mockPrisma.demoLead.create.mockResolvedValue({ id: 'lead-id-2' });
      await service.createLead({ domain: 'b.com' });
      expect(mockPrisma.demoLead.create).toHaveBeenCalledWith({
        data: { email: null, name: null, domain: 'b.com', utm: undefined },
        select: { id: true },
      });
    });

    it('passes utm as undefined when utm is null', async () => {
      mockPrisma.demoLead.create.mockResolvedValue({ id: 'lead-id-3' });
      await service.createLead({ email: 'a@b.com', domain: 'b.com', utm: null });
      expect(mockPrisma.demoLead.create).toHaveBeenCalledWith({
        data: { email: 'a@b.com', name: null, domain: 'b.com', utm: undefined },
        select: { id: true },
      });
    });

    it('passes utm as undefined when utm is omitted', async () => {
      mockPrisma.demoLead.create.mockResolvedValue({ id: 'lead-id-4' });
      await service.createLead({ email: 'a@b.com', domain: 'b.com' });
      const calls = mockPrisma.demoLead.create.mock.calls as Array<[{ data: { utm: unknown } }]>;
      expect(calls[0][0].data.utm).toBeUndefined();
    });

    it('creates lead with only domain (email and name absent)', async () => {
      mockPrisma.demoLead.create.mockResolvedValue({ id: 'lead-id-5' });
      const result = await service.createLead({ domain: 'example.com' });
      expect(result).toEqual({ id: 'lead-id-5' });
      const calls = mockPrisma.demoLead.create.mock.calls as Array<
        [{ data: Record<string, unknown> }]
      >;
      expect(calls[0][0].data.email).toBeNull();
      expect(calls[0][0].data.name).toBeNull();
    });
  });

  describe('findById', () => {
    it('returns the lead id, email, and name when found', async () => {
      mockPrisma.demoLead.findUnique.mockResolvedValue({
        id: 'lead-1',
        email: 'a@b.com',
        name: 'Konstantin',
      });
      const result = await service.findById('lead-1');
      expect(result).toEqual({ id: 'lead-1', email: 'a@b.com', name: 'Konstantin' });
      expect(mockPrisma.demoLead.findUnique).toHaveBeenCalledWith({
        where: { id: 'lead-1' },
        select: { id: true, email: true, name: true },
      });
    });

    it('returns null email and null name when both are absent', async () => {
      mockPrisma.demoLead.findUnique.mockResolvedValue({ id: 'lead-2', email: null, name: null });
      const result = await service.findById('lead-2');
      expect(result).toEqual({ id: 'lead-2', email: null, name: null });
    });

    it('returns null when lead is not found', async () => {
      mockPrisma.demoLead.findUnique.mockResolvedValue(null);
      const result = await service.findById('missing-id');
      expect(result).toBeNull();
    });
  });

  describe('recordRun', () => {
    it('calls prisma.demoRun.create with the correct args', async () => {
      mockPrisma.demoRun.create.mockResolvedValue({});
      await service.recordRun({
        leadId: 'lead-1',
        triggerRule: 'welcome',
        subject: 'Hello!',
        bodyText: 'Body text',
        openRatePct: 57,
        ctaRatePct: 4.5,
        reasoning: 'Welcome emails have high open rates.',
      });
      expect(mockPrisma.demoRun.create).toHaveBeenCalledWith({
        data: {
          leadId: 'lead-1',
          triggerRule: 'welcome',
          subject: 'Hello!',
          bodyText: 'Body text',
          openRatePct: 57,
          ctaRatePct: 4.5,
          reasoning: 'Welcome emails have high open rates.',
        },
      });
    });

    it('resolves void', async () => {
      mockPrisma.demoRun.create.mockResolvedValue({});
      await expect(
        service.recordRun({
          leadId: 'x',
          triggerRule: 'welcome',
          subject: 's',
          bodyText: 'b',
          openRatePct: 50,
          ctaRatePct: 3,
          reasoning: 'r',
        }),
      ).resolves.toBeUndefined();
    });
  });
});
