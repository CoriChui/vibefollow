/**
 * RepliesController — REST endpoints for the founder-facing replies feed.
 *
 * Route structure:
 *   GET  /api/projects/:projectId/replies                                  — paginated list, newest first
 *   GET  /api/projects/:projectId/replies/:id                              — single reply + draft excerpt
 *   POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/approve — approve & send reply draft
 *   POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/skip    — skip reply draft
 *   POST /api/projects/:projectId/replies/:replyId/drafts/:draftId/edit    — edit reply draft (append-only)
 *   POST /api/projects/:projectId/replies/:replyId/regenerate              — regenerate reply draft
 *
 * Auth:
 *   JwtAuthGuard is applied globally (registered as APP_GUARD in AppModule). All
 *   routes here are JWT-protected by default. No need for per-method @UseGuards().
 *
 * Ownership:
 *   RepliesService / ReplyDraftService assert founder owns the project before
 *   returning data or making mutations. Non-owner / missing project → 404.
 *
 * Response envelope:
 *   List: returns { data, meta: { pagination: { total, offset, limit } } } directly.
 *   Detail: returns { data: { reply, draftExcerpt, latestReplyDraft } } — wrapped by EnvelopeInterceptor.
 */

import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { FounderWithoutPassword } from '../auth/strategies/jwt.strategy.js';
import { CurrentFounder } from '../auth/decorators/current-founder.decorator.js';
import { RepliesService } from './replies.service.js';
import { ReplyDraftService } from './reply-draft.service.js';
import { ListRepliesQueryDto } from './dto/list-replies.query.dto.js';
import { ApproveReplyDraftDto } from './dto/approve-reply-draft.dto.js';
import { EditReplyDraftDto } from './dto/edit-reply-draft.dto.js';

@Controller('projects/:projectId/replies')
export class RepliesController {
  constructor(
    private readonly repliesService: RepliesService,
    private readonly replyDraftService: ReplyDraftService,
  ) {}

  // ── Read endpoints ──────────────────────────────────────────────────────────

  @Get()
  async list(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Query() q: ListRepliesQueryDto,
  ) {
    return this.repliesService.listForProject(founder.id, projectId, q);
  }

  @Get(':id')
  async getOne(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.repliesService.getOne(founder.id, projectId, id);
  }

  // ── ReplyDraft action endpoints ─────────────────────────────────────────────

  @Post(':replyId/drafts/:draftId/approve')
  async approveReplyDraft(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('replyId', new ParseUUIDPipe()) _replyId: string,
    @Param('draftId', new ParseUUIDPipe()) draftId: string,
    @Body() _dto: ApproveReplyDraftDto,
  ) {
    return this.replyDraftService.approveAndSend({
      founderId: founder.id,
      projectId,
      replyDraftId: draftId,
    });
  }

  @Post(':replyId/drafts/:draftId/skip')
  async skipReplyDraft(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('replyId', new ParseUUIDPipe()) _replyId: string,
    @Param('draftId', new ParseUUIDPipe()) draftId: string,
  ) {
    return this.replyDraftService.skip({
      founderId: founder.id,
      projectId,
      replyDraftId: draftId,
    });
  }

  @Post(':replyId/drafts/:draftId/edit')
  async editReplyDraft(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('replyId', new ParseUUIDPipe()) _replyId: string,
    @Param('draftId', new ParseUUIDPipe()) draftId: string,
    @Body() dto: EditReplyDraftDto,
  ) {
    return this.replyDraftService.editAndSave({
      founderId: founder.id,
      projectId,
      replyDraftId: draftId,
      bodyText: dto.bodyText,
    });
  }

  @Post(':replyId/regenerate')
  async regenerateReplyDraft(
    @CurrentFounder() founder: FounderWithoutPassword,
    @Param('projectId', new ParseUUIDPipe()) projectId: string,
    @Param('replyId', new ParseUUIDPipe()) replyId: string,
  ) {
    return this.replyDraftService.regenerate({
      founderId: founder.id,
      projectId,
      replyId,
    });
  }
}
