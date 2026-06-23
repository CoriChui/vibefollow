import { Controller, Get, Param, Query, UseGuards } from '@nestjs/common';
import { DateTime } from 'luxon';
import { AdminGuard } from './admin.guard.js';
import {
  AdminUsersService,
  type AdminUserDetail,
  type AdminUserRow,
} from './admin-users.service.js';
import { CogsService, type CogsSummary } from './cogs.service.js';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(
    private readonly cogs: CogsService,
    private readonly adminUsers: AdminUsersService,
  ) {}

  /**
   * Returns per-founder COGS for the given calendar month (default: current).
   * Founders sorted by descending cost so the heaviest spenders are at top.
   */
  @Get('cogs')
  async cogsOverview(@Query('yearMonth') yearMonth?: string): Promise<{ data: CogsSummary }> {
    const month = yearMonth ?? DateTime.utc().toFormat('yyyy-MM');
    return { data: await this.cogs.getCogs(month) };
  }

  /**
   * Paginated roster of all founders with per-founder rollups. `limit` is
   * clamped to 1..100 (default 25); `offset` is clamped to >= 0 (default 0).
   */
  @Get('users')
  async listUsers(
    @Query('offset') offset?: string,
    @Query('limit') limit?: string,
    @Query('search') search?: string,
  ): Promise<{
    data: AdminUserRow[];
    meta: { pagination: { total: number; offset: number; limit: number } };
  }> {
    const safeOffset = clampOffset(offset);
    const safeLimit = clampLimit(limit);
    const { rows, total } = await this.adminUsers.list({
      offset: safeOffset,
      limit: safeLimit,
      search,
    });
    return {
      data: rows,
      meta: { pagination: { total, offset: safeOffset, limit: safeLimit } },
    };
  }

  /** Full per-founder profile (founder fields + per-project breakdown). */
  @Get('users/:id')
  async getUser(@Param('id') id: string): Promise<{ data: AdminUserDetail }> {
    return { data: await this.adminUsers.detail(id) };
  }
}

function clampLimit(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return DEFAULT_LIMIT;
  return Math.min(MAX_LIMIT, Math.max(1, parsed));
}

function clampOffset(raw?: string): number {
  const parsed = Number.parseInt(raw ?? '', 10);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, parsed);
}
