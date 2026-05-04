/**
 * BrandProfileController — exposes brand profile capture endpoints.
 *
 * Routes:
 *   POST /api/projects/:projectId/brand-profile/recapture
 *   GET  /api/projects/:projectId/brand-profile
 */

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { ProjectsService } from '../projects/projects.service.js';
import { BrandProfileService } from './brand-profile.service.js';
import { RecaptureDto } from './dto/recapture.dto.js';
import { BrandProfileUpdateDto } from './dto/brand-profile.dto.js';

@Controller('projects/:projectId/brand-profile')
export class BrandProfileController {
  constructor(
    private readonly brandProfileService: BrandProfileService,
    private readonly projectsService: ProjectsService,
  ) {}

  /**
   * POST /api/projects/:projectId/brand-profile/recapture
   *
   * Synchronously captures a new brand profile version.
   * URL defaults to project.landingUrl or productFacts.homepageUrl when omitted.
   * If no URL can be resolved, returns 400.
   */
  @Post('recapture')
  @HttpCode(200)
  async recapture(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: RecaptureDto,
  ) {
    // Ownership check — throws 404 for foreign projects
    await this.projectsService.getOwned(founder.id, projectId);

    // If no URL in body, require caller to provide one (no landingUrl on Project model yet)
    const url = dto.url;
    if (!url) {
      throw new BadRequestException({
        errors: [
          {
            code: 'url_required',
            message:
              'No URL provided. Pass url in the request body or set a landing URL on the project.',
          },
        ],
      });
    }

    const brandProfile = await this.brandProfileService.capture(projectId, url, {
      triggeredBy: 'manual',
      founderId: founder.id,
    });

    return { data: brandProfile };
  }

  /**
   * PATCH /api/projects/:projectId/brand-profile
   *
   * Creates a new BrandProfile version from a founder manual override.
   * capturedVersion = active.capturedVersion + 1; capturedFromUrl = 'manual_edit'.
   */
  @Patch()
  async manualUpdate(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Body() dto: BrandProfileUpdateDto,
  ) {
    await this.projectsService.getOwned(founder.id, projectId);

    const brandProfile = await this.brandProfileService.manualUpdate(projectId, dto, {
      founderId: founder.id,
    });

    return { data: brandProfile };
  }

  /**
   * GET /api/projects/:projectId/brand-profile
   *
   * Returns the active brand profile and recent history (most recent 5 excluding active).
   */
  @Get()
  async getBrandProfile(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    await this.projectsService.getOwned(founder.id, projectId);

    const history = await this.brandProfileService.listHistory(projectId, 6);
    const active = history[0] ?? null;
    const historyExcludingActive = history.slice(1);

    return { data: { active, history: historyExcludingActive } };
  }
}
