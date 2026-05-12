/**
 * EmailDomainController — REST endpoints for founder domain management.
 *
 * Routes:
 *   POST   /api/projects/:id/email-domain  — register a domain (onboarding step)
 *   GET    /api/projects/:id/email-domain  — poll verification status (frontend 30s poll)
 *
 * Both routes are JWT-guarded by the global JwtAuthGuard (set in AppModule).
 */

import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { PrismaService } from '../../database/prisma.service.js';
import { EmailDomainService, type DnsRecords } from './email-domain.service.js';
import { CreateEmailDomainDto } from './dto/create-email-domain.dto.js';
import type { Domain } from '@prisma/client';

interface EmailDomainResponse {
  domain: Domain;
  dnsRecords: DnsRecords;
}

@Controller('projects/:id/email-domain')
export class EmailDomainController {
  private readonly logger = new Logger(EmailDomainController.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly emailDomainService: EmailDomainService,
  ) {}

  /**
   * POST /api/projects/:id/email-domain
   *
   * Register a new sending domain for this project. Creates Postmark Domain +
   * trial Sender Signature, persists the Domain row, and enqueues DKIM polling.
   *
   * Returns the Domain row + DNS records the founder must set.
   */
  @Post()
  @HttpCode(201)
  async registerDomain(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
    @Body() dto: CreateEmailDomainDto,
  ): Promise<EmailDomainResponse> {
    await this.assertProjectOwnership(founder.id, projectId);

    const existing = await this.emailDomainService.getDomainForProject(projectId);
    if (existing) {
      throw new BadRequestException({
        errors: [
          {
            code: 'domain_already_registered',
            message: 'A domain is already registered for this project.',
            field: 'domain',
          },
        ],
      });
    }

    // Race-safety: the existing-check above is TOCTOU — between it and the
    // registerDomain() call, a concurrent request from the same founder (e.g.
    // double-click on "Save & continue") can slip through. Translate the
    // Prisma P2002 (unique-violation) and Postmark "already exists" responses
    // that the loser will hit into the same 400 the existence check returns,
    // instead of bubbling up as a generic 500.
    let domain;
    let dnsRecords;
    try {
      ({ domain, dnsRecords } = await this.emailDomainService.registerDomain(
        projectId,
        dto.domain,
      ));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      const isP2002 =
        typeof err === 'object' &&
        err !== null &&
        'code' in err &&
        (err as { code: string }).code === 'P2002';
      const isPostmarkAlreadyExists = /already exists|already registered|domain.*exists/i.test(
        message,
      );
      if (isP2002 || isPostmarkAlreadyExists) {
        throw new BadRequestException({
          errors: [
            {
              code: 'domain_already_registered',
              message: 'A domain is already registered for this project.',
              field: 'domain',
            },
          ],
        });
      }
      throw err;
    }

    this.logger.log(
      { projectId, domain: domain.name, domainId: domain.id },
      'Email domain registered',
    );

    return { domain, dnsRecords };
  }

  /**
   * POST /api/projects/:id/email-domain/recheck
   *
   * Founder-triggered re-check. Enqueues an immediate DKIM poll job, which
   * calls Postmark's verifyDkim and updates the local Domain row on success.
   * Used by the "Re-check DNS" button on Settings → Sending.
   *
   * Returns `{ enqueued: false }` if there's no domain or the domain is
   * already verified — both cases are no-ops, not errors.
   */
  @Post('recheck')
  async recheckDomain(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ data: { enqueued: boolean } }> {
    await this.assertProjectOwnership(founder.id, projectId);
    const result = await this.emailDomainService.requestRecheck(projectId);
    return { data: result };
  }

  /**
   * POST /api/projects/:id/email-domain/revalidate
   *
   * Called by the wizard on mount of the post-verify screens so a founder who
   * removed their DNS records after first verify doesn't keep seeing the
   * "DNS verified" state. Asks Postmark for fresh state and flips the local
   * row back to `pending_dns` when DKIM no longer validates. No-op when the
   * domain is missing or already unverified.
   */
  @Post('revalidate')
  async revalidateDomain(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
  ): Promise<{ data: { stillVerified: boolean } }> {
    await this.assertProjectOwnership(founder.id, projectId);
    const result = await this.emailDomainService.revalidateDkim(projectId);
    return { data: result };
  }

  /**
   * GET /api/projects/:id/email-domain
   *
   * Returns the current Domain row + DNS records. Used by the frontend for
   * 30s polling during DNS propagation. Returns 404 if no domain registered yet.
   */
  @Get()
  async getDomain(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('id', new ParseUUIDPipe()) projectId: string,
  ): Promise<EmailDomainResponse> {
    await this.assertProjectOwnership(founder.id, projectId);

    const domain = await this.emailDomainService.getDomainForProject(projectId);
    if (!domain) {
      throw new NotFoundException({
        errors: [
          {
            code: 'domain_not_registered',
            message: 'No email domain has been registered for this project yet.',
          },
        ],
      });
    }

    const dnsRecords = this.emailDomainService.buildDnsRecords(domain);
    return { domain, dnsRecords };
  }

  // ---------------------------------------------------------------------------
  // Private helpers
  // ---------------------------------------------------------------------------

  private async assertProjectOwnership(founderId: string, projectId: string): Promise<void> {
    const project = await this.prisma.project.findFirst({
      where: { id: projectId, founderId },
    });
    if (!project) {
      throw new NotFoundException({
        errors: [{ code: 'project_not_found', message: 'Project not found' }],
      });
    }
  }
}
