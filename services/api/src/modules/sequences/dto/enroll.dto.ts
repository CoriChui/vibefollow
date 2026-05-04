/**
 * EnrollDto — payload for POST /api/projects/:projectId/sequences/:sequenceId/enroll
 */

import { IsOptional, IsString, IsUUID } from 'class-validator';

export class EnrollDto {
  @IsUUID()
  trackedUserId!: string;

  @IsOptional()
  @IsString()
  confirmationToken?: string;
}
