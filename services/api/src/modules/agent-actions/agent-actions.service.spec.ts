import { Test, TestingModule } from '@nestjs/testing';
import { NotFoundException } from '@nestjs/common';
import { ChatSurface, AgentActionStatus } from '@prisma/client';
import { AgentActionsService } from './agent-actions.service.js';
import { PrismaService } from '../../database/prisma.service.js';
import { ProjectsService } from '../projects/projects.service.js';

const FAKE_PROJECT_ID = '00000000-0000-4000-8000-000000000001';
const FAKE_FOUNDER_ID = '00000000-0000-4000-8000-000000000002';
const FAKE_API_KEY_ID = '00000000-0000-4000-8000-000000000003';

function makeAgentActionRow(overrides: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-000000000010',
    founderId: FAKE_FOUNDER_ID,
    projectId: FAKE_PROJECT_ID,
    sessionId: null,
    messageId: null,
    surface: ChatSurface.mcp_stdio,
    apiKeyId: FAKE_API_KEY_ID,
    ipAddress: '127.0.0.1',
    toolName: 'list_users',
    toolUseId: null,
    status: AgentActionStatus.executed,
    requiresApproval: false,
    idempotencyKey: null,
    argsJson: {},
    beforeState: null,
    afterState: null,
    errorMessage: null,
    costMicroUsd: null,
    createdAt: new Date('2026-01-01T12:00:00Z'),
    apiKey: { name: 'My MCP Key' },
    ...overrides,
  };
}

describe('AgentActionsService', () => {
  let service: AgentActionsService;
  let prisma: {
    agentAction: { findMany: jest.Mock };
  };
  let projectsService: { getOwned: jest.Mock };

  const fakeProject = {
    id: FAKE_PROJECT_ID,
    founderId: FAKE_FOUNDER_ID,
    name: 'Test Project',
    timezone: 'UTC',
    status: 'active' as const,
    createdAt: new Date(),
    updatedAt: new Date(),
  };

  beforeEach(async () => {
    prisma = {
      agentAction: {
        findMany: jest.fn(),
      },
    };

    projectsService = {
      getOwned: jest.fn().mockResolvedValue(fakeProject),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AgentActionsService,
        { provide: PrismaService, useValue: prisma },
        { provide: ProjectsService, useValue: projectsService },
      ],
    }).compile();

    service = module.get<AgentActionsService>(AgentActionsService);
  });

  describe('listForProject', () => {
    it('validates project ownership via projectsService.getOwned', async () => {
      prisma.agentAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID);

      expect(projectsService.getOwned).toHaveBeenCalledWith(FAKE_FOUNDER_ID, FAKE_PROJECT_ID);
    });

    it('throws NotFoundException when project does not belong to founder', async () => {
      projectsService.getOwned.mockRejectedValue(
        new NotFoundException({ code: 'project_not_found', message: 'Project not found' }),
      );

      await expect(service.listForProject(FAKE_PROJECT_ID, 'wrong-founder')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('queries with projectId filter and descending createdAt order', async () => {
      prisma.agentAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID);

      expect(prisma.agentAction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: FAKE_PROJECT_ID },
          orderBy: { createdAt: 'desc' },
        }),
      );
    });

    it('applies surface filter when provided', async () => {
      prisma.agentAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID, {
        surface: ChatSurface.mcp_stdio,
      });

      expect(prisma.agentAction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { projectId: FAKE_PROJECT_ID, surface: ChatSurface.mcp_stdio },
        }),
      );
    });

    it('defaults to limit 50 when no limit provided', async () => {
      prisma.agentAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID);

      expect(prisma.agentAction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 50 }),
      );
    });

    it('caps limit at 200 even when a higher value is passed', async () => {
      prisma.agentAction.findMany.mockResolvedValue([]);

      await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID, { limit: 9999 });

      expect(prisma.agentAction.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ take: 200 }),
      );
    });

    it('transforms rows: uses (deleted) when apiKey is null', async () => {
      prisma.agentAction.findMany.mockResolvedValue([makeAgentActionRow({ apiKey: null })]);

      const result = await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID);

      expect(result).toHaveLength(1);
      expect(result[0]?.apiKeyName).toBe('(deleted)');
    });

    it('transforms rows: maps apiKey name when present', async () => {
      prisma.agentAction.findMany.mockResolvedValue([
        makeAgentActionRow({ apiKey: { name: 'My MCP Key' } }),
      ]);

      const result = await service.listForProject(FAKE_PROJECT_ID, FAKE_FOUNDER_ID);

      expect(result[0]?.apiKeyName).toBe('My MCP Key');
      expect(result[0]?.toolName).toBe('list_users');
      expect(result[0]?.status).toBe(AgentActionStatus.executed);
      expect(result[0]?.ipAddress).toBe('127.0.0.1');
    });
  });
});
