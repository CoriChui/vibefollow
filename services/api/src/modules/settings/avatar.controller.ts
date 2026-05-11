/**
 * AvatarController — upload, remove, and serve project avatars.
 *
 * Routes:
 *   POST   /api/projects/:projectId/settings/avatar  (auth: founder, multipart `file`)
 *   DELETE /api/projects/:projectId/settings/avatar  (auth: founder)
 *   GET    /api/projects/:projectId/avatar           (PUBLIC — embedded as <img> src in
 *                                                     outbound email HTML; recipients'
 *                                                     MUAs fetch this without auth.)
 *
 * The public GET sets Cache-Control headers tuned for email-client image fetching:
 * a short max-age (15m) so an avatar change becomes visible in re-rendered emails
 * without aggressive invalidation. ETag is the avatarUpdatedAt timestamp.
 */

import {
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Request, Response } from 'express';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { Public } from '../auth/decorators/public.decorator.js';
import { ProjectsService } from '../projects/projects.service.js';
import { AvatarService } from './avatar.service.js';

@Controller()
export class AvatarController {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly avatarService: AvatarService,
  ) {}

  @Post('projects/:projectId/settings/avatar')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024 } }))
  async upload(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ): Promise<{ data: { updatedAt: string } }> {
    await this.projectsService.getOwned(founder.id, projectId);
    const result = await this.avatarService.upload(projectId, file as Express.Multer.File);
    return { data: { updatedAt: result.updatedAt.toISOString() } };
  }

  @Delete('projects/:projectId/settings/avatar')
  @HttpCode(204)
  async remove(
    @CurrentFounder() founder: { id: string },
    @Param('projectId', ParseUUIDPipe) projectId: string,
  ): Promise<void> {
    await this.projectsService.getOwned(founder.id, projectId);
    await this.avatarService.remove(projectId);
  }

  @Get('projects/:projectId/avatar')
  @Public()
  async serve(
    @Param('projectId', ParseUUIDPipe) projectId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    let avatar;
    try {
      avatar = await this.avatarService.getForProject(projectId);
    } catch (err) {
      if (err instanceof NotFoundException) {
        res
          .status(404)
          .json({ errors: [{ code: 'no_avatar', message: 'No avatar for project.' }] });
        return;
      }
      throw err;
    }

    const etag = `W/"${avatar.updatedAt.getTime()}"`;
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }

    res.setHeader('Content-Type', avatar.mimeType);
    res.setHeader('Cache-Control', 'public, max-age=900'); // 15 min — fast enough for edits.
    res.setHeader('ETag', etag);
    res.send(avatar.bytes);
  }
}
