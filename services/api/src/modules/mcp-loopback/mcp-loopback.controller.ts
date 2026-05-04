/**
 * McpLoopbackController
 *
 * Exposes two internal endpoints consumed by the MCP stdio server:
 *   POST /api/internal/mcp/tools/:toolName  — invoke a tool
 *   POST /api/internal/mcp/resources/read   — read a resource by URI
 *
 * Authentication is handled by McpKeyAuthGuard (AF_MCP_ bearer token).
 * The global JwtAuthGuard is bypassed via @Public().
 */

import { Body, Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import type { ApiKey, Project } from '@prisma/client';
import type { Request } from 'express';
import { Public } from '../auth/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/zod/zod-validation.pipe.js';
import { McpKeyAuthGuard } from './mcp-key-auth.guard.js';
import { McpRateLimitGuard } from './mcp-rate-limit.guard.js';
import { McpLoopbackService, InvokeToolResult } from './mcp-loopback.service.js';
import { InvokeToolDtoSchema, type InvokeToolDto } from './dto/invoke-tool.dto.js';
import { ReadResourceDtoSchema, type ReadResourceDto } from './dto/read-resource.dto.js';
import type { ResourceContents } from '@ai-revenue-manager/mcp-tools';

type McpRequest = Request & {
  apiKey: ApiKey;
  project: Project;
  scopes: string[];
  ipAddress: string;
};

@Controller('internal/mcp')
@Public()
@UseGuards(McpKeyAuthGuard, McpRateLimitGuard)
export class McpLoopbackController {
  constructor(private readonly mcpService: McpLoopbackService) {}

  /**
   * POST /api/internal/mcp/tools/:toolName
   * Invoke a registered tool. Returns { data: { result, rowCount? } }.
   */
  @Post('tools/:toolName')
  @HttpCode(200)
  async invokeTool(
    @Req() req: McpRequest,
    @Param('toolName') toolName: string,
    @Body(new ZodValidationPipe(InvokeToolDtoSchema)) body: InvokeToolDto,
  ): Promise<{ data: InvokeToolResult }> {
    const result = await this.mcpService.invokeTool(toolName, body.args ?? {}, {
      projectId: req.project.id,
      founderId: req.project.founderId,
      apiKeyId: req.apiKey.id,
      scopes: req.scopes,
      ipAddress: req.ipAddress,
      idempotencyKey: body.idempotencyKey,
      confirmationToken: body.confirmationToken,
    });
    return { data: result };
  }

  /**
   * POST /api/internal/mcp/resources/read
   * Read a resource by af:// URI. Returns { data: { uri, mimeType, text } }.
   */
  @Post('resources/read')
  @HttpCode(200)
  async readResource(
    @Req() req: McpRequest,
    @Body(new ZodValidationPipe(ReadResourceDtoSchema)) body: ReadResourceDto,
  ): Promise<{ data: ResourceContents }> {
    const result = await this.mcpService.readResource(body.uri, {
      projectId: req.project.id,
      founderId: req.project.founderId,
      apiKeyId: req.apiKey.id,
      scopes: req.scopes,
      ipAddress: req.ipAddress,
    });
    return { data: result };
  }
}
