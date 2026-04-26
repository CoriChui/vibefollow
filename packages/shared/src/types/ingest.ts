import { z } from 'zod';

export const TrackedUserUpsertDto = z.object({
  external_user_id: z.string().min(1),
  email: z.string().email().optional(),
  timezone: z.string().optional(),
  traits: z.record(z.string(), z.unknown()).optional(),
});

export type TrackedUserUpsertDto = z.infer<typeof TrackedUserUpsertDto>;

export const EventCreateDto = z.object({
  external_user_id: z.string().min(1),
  name: z.string().min(1).max(64),
  timestamp: z.string().datetime({ offset: true }).optional(),
  properties: z.record(z.string(), z.unknown()).optional(),
});

export type EventCreateDto = z.infer<typeof EventCreateDto>;

export const BatchEventCreateDto = z.object({
  events: z.array(EventCreateDto).max(100),
});

export type BatchEventCreateDto = z.infer<typeof BatchEventCreateDto>;
