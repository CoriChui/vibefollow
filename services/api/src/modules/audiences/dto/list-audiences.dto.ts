import { Audience } from '@prisma/client';

export type AudienceDto = Pick<
  Audience,
  | 'id'
  | 'projectId'
  | 'name'
  | 'predicateJson'
  | 'cachedCount'
  | 'cachedAt'
  | 'createdAt'
  | 'updatedAt'
>;
