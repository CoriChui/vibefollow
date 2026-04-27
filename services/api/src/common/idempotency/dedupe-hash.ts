import { createHash } from 'node:crypto';

export function hashEvent(
  externalUserId: string,
  eventName: string,
  occurredAtIso: string,
): string {
  return createHash('sha256')
    .update(`${externalUserId}|${eventName}|${occurredAtIso}`)
    .digest('hex');
}
