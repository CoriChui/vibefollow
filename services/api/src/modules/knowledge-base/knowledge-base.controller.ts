import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { KnowledgeBaseService } from './knowledge-base.service.js';
import { AddUrlDto } from './dto/add-url.dto.js';
import { AddTextDto } from './dto/add-text.dto.js';
import { CommitFileDto } from './dto/commit-file.dto.js';
import { ListSourcesQueryDto } from './dto/list-sources.query.dto.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import type { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';

/** Maximum file size for document uploads: 25 MB. */
const MAX_FILE_SIZE_BYTES = 25 * 1024 * 1024;

@Controller('projects/:projectId/knowledge')
export class KnowledgeBaseController {
  constructor(
    private readonly kb: KnowledgeBaseService,
    private readonly projects: ProjectsService,
  ) {}

  // ── POST /sources/url ─────────────────────────────────────────────────────

  @Post('sources/url')
  @HttpCode(202)
  async addUrl(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AddUrlDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const result = await this.kb.addUrl(projectId, dto.url);
    return { data: result };
  }

  // ── POST /sources/text ────────────────────────────────────────────────────

  @Post('sources/text')
  @HttpCode(202)
  async addText(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: AddTextDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const result = await this.kb.addText(projectId, dto.title, dto.content);
    return { data: result };
  }

  // ── POST /sources/file ────────────────────────────────────────────────────

  @Post('sources/file')
  @HttpCode(202)
  @UseInterceptors(FileInterceptor('file'))
  async addFile(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) {
      throw new BadRequestException({ code: 'file_missing', message: 'No file uploaded' });
    }

    await this.projects.getOwned(founder.id, projectId);

    const result = await this.kb.addFile(projectId, {
      buffer: file.buffer,
      mimeType: file.mimetype,
      filename: file.originalname,
    });

    return { data: result };
  }

  // ── POST /sources/file/extract ────────────────────────────────────────────

  @Post('sources/file/extract')
  @HttpCode(200)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_FILE_SIZE_BYTES },
    }),
  )
  async extractFile(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    if (!file) {
      throw new BadRequestException({
        errors: [{ code: 'file_missing', message: 'No file uploaded' }],
      });
    }

    await this.projects.getOwned(founder.id, projectId);

    const payload = await this.kb.extractDocumentSections({
      buffer: file.buffer,
      mimeType: file.mimetype,
      filename: file.originalname,
    });

    return { data: payload };
  }

  // ── POST /sources/file/commit ─────────────────────────────────────────────

  @Post('sources/file/commit')
  @HttpCode(200)
  async commitFile(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Body() dto: CommitFileDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);

    const result = await this.kb.commitDocumentSections(
      projectId,
      dto.extractionId,
      dto.selectedSectionIds,
    );

    return { data: result };
  }

  // ── GET /sources ──────────────────────────────────────────────────────────

  @Get('sources')
  async listSources(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Query() q: ListSourcesQueryDto,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    const { rows, total } = await this.kb.listSources(projectId, q);
    return {
      data: rows,
      meta: { pagination: { total, offset: q.offset, limit: q.limit } },
    };
  }

  // ── DELETE /sources/:sourceId ─────────────────────────────────────────────

  @Delete('sources/:sourceId')
  @HttpCode(204)
  async deleteSource(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sourceId', ParseUUIDPipe) sourceId: string,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    await this.kb.deleteSource(projectId, sourceId);
  }

  // ── POST /sources/:sourceId/reindex ──────────────────────────────────────

  @Post('sources/:sourceId/reindex')
  @HttpCode(202)
  async reindexSource(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Param('sourceId', ParseUUIDPipe) sourceId: string,
  ) {
    await this.projects.getOwned(founder.id, projectId);
    await this.kb.reindexSource(projectId, sourceId);
    return { data: { queued: true } };
  }
}
