import { IsIn } from 'class-validator';
import { ProjectStatus } from '@prisma/client';

/**
 * REST kill switch — flip a project between `active` and `paused_manual` without
 * going through the chat agent. Used by the dashboard's pause/resume button and
 * by founders running curl during incident response.
 *
 * `paused_bounce` and `paused_spam` are not accepted here — those statuses are
 * driven by webhook handlers, never by a manual REST call.
 */
export class UpdateProjectStatusDto {
  @IsIn([ProjectStatus.active, ProjectStatus.paused_manual])
  status!: typeof ProjectStatus.active | typeof ProjectStatus.paused_manual;
}
