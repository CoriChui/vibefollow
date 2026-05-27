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
import { PrismaService } from '../../database/prisma.service.js';
import { BrandProfileService } from './brand-profile.service.js';
import { FooterScrapeService } from './footer-scrape.service.js';
import { RecaptureDto } from './dto/recapture.dto.js';
import { BrandProfileUpdateDto } from './dto/brand-profile.dto.js';

@Controller('projects/:projectId/brand-profile')
export class BrandProfileController {
  constructor(
    private readonly brandProfileService: BrandProfileService,
    private readonly projectsService: ProjectsService,
    private readonly prisma: PrismaService,
    private readonly footerScrape: FooterScrapeService,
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

    // Resolve URL from request body, falling back to the most recent
    // captured (non-manual_edit) brand-profile URL. The frontend's "Re-scan"
    // button doesn't ask the founder for a URL because we already crawled
    // one during onboarding — and `active.capturedFromUrl` is `'manual_edit'`
    // whenever the founder edited the profile by hand, so passing it as `url`
    // would 400 the request.
    let url = dto.url;
    if (!url) {
      const recentlyCaptured = await this.prisma.brandProfile.findFirst({
        where: {
          projectId,
          capturedFromUrl: { not: 'manual_edit' },
          NOT: { capturedFromUrl: null },
        },
        orderBy: { capturedVersion: 'desc' },
        select: { capturedFromUrl: true },
      });
      if (recentlyCaptured?.capturedFromUrl) {
        url = recentlyCaptured.capturedFromUrl;
      }
    }
    if (!url) {
      throw new BadRequestException({
        errors: [
          {
            code: 'url_required',
            message:
              'No URL provided and no prior auto-captured brand profile to fall back to. ' +
              'Pass url in the request body.',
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

  /**
   * GET /api/projects/:projectId/brand-profile/footer-suggestions
   *
   * Scrapes the project's homepage (and a few common sub-paths for the
   * mailing-address lookup) and returns candidate values for the email-
   * footer settings: brand logo URL, tagline, social links, and a postal
   * address. The settings UI surfaces these as "we found this — confirm?"
   * pre-fills; values are NOT auto-applied (compliance-critical).
   */
  @Get('footer-suggestions')
  async getFooterSuggestions(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
  ) {
    await this.projectsService.getOwned(founder.id, projectId);
    const candidates = await this.footerScrape.suggestForProject(projectId);
    return { data: candidates };
  }
}
