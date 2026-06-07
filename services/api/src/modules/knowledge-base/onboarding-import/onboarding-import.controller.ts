import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { OnboardingImportService } from './onboarding-import.service.js';
import { AutoImportDto } from './dto/auto-import.dto.js';
import { UpdateProductFactsDto } from './dto/update-product-facts.dto.js';
import { CurrentFounder } from '../../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../../projects/projects.service.js';
import type { FounderWithoutPassword } from '../../auth/strategies/jwt.strategy.js';

@Controller('projects/:projectId/onboarding')
export class OnboardingImportController {
  constructor(
    private readonly service: OnboardingImportService,
    private readonly projects: ProjectsService,
  ) {}

  /**
   * POST /api/projects/:projectId/onboarding/auto-import
   * Enqueues the async import job and returns immediately. Idempotent while
   * a run is queued/running. Progress is polled via GET /import-status.
   */
  @Post('auto-import')
  @HttpCode(202)
  async autoImport(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AutoImportDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const result = await this.service.startImport(projectId, dto.homepageUrl, founder.id);
    return { data: result };
  }

  /**
   * GET /api/projects/:projectId/onboarding/import-status
   * 'none' | 'queued' | 'running' | 'ready' | 'failed' (+ errorMessage on failed).
   */
  @Get('import-status')
  async importStatus(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    return { data: await this.service.getImportStatus(projectId) };
  }

  /**
   * GET /api/projects/:projectId/onboarding/product-facts
   * Returns the persisted ProductFacts for hydration on step 2 of the
   * onboarding wizard. The wizard's localStorage scratch state is the
   * happy path; this endpoint backs the "different device / cleared
   * storage" recovery path so the founder doesn't see an empty form
   * after auto-import already populated the facts. 404 when nothing
   * has been imported yet.
   */
  @Get('product-facts')
  async getProductFacts(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const facts = await this.service.getProductFacts(projectId);
    if (!facts) {
      throw new NotFoundException({
        errors: [{ code: 'product_facts_not_found', message: 'No product facts for this project' }],
      });
    }
    return { data: facts };
  }

  /**
   * PATCH /api/projects/:projectId/onboarding/product-facts
   * Upserts the ProductFacts row with founder-corrected data and re-seeds a derived KB chunk.
   */
  @Patch('product-facts')
  @HttpCode(200)
  async updateProductFacts(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: UpdateProductFactsDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const facts = await this.service.updateProductFacts(projectId, dto);
    return { data: facts };
  }
}
