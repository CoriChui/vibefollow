import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { DateTime } from 'luxon';
import { AdminGuard } from './admin.guard.js';
import { CogsService, type CogsSummary } from './cogs.service.js';

@Controller('admin')
@UseGuards(AdminGuard)
export class AdminController {
  constructor(private readonly cogs: CogsService) {}

  /**
   * Returns per-founder COGS for the given calendar month (default: current).
   * Founders sorted by descending cost so the heaviest spenders are at top.
   */
  @Get('cogs')
  async cogsOverview(@Query('yearMonth') yearMonth?: string): Promise<{ data: CogsSummary }> {
    const month = yearMonth ?? DateTime.utc().toFormat('yyyy-MM');
    return { data: await this.cogs.getCogs(month) };
  }
}
