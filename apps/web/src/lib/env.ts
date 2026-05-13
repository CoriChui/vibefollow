import { z } from 'zod';

export const webEnvSchema = z.object({
  VITE_API_URL: z.string().url(),
  // Trial-period sending parent shown on the post-DKIM celebration screen.
  // Dev default = the locally-tunneled Postmark-DKIM'd parent; production
  // overrides via apps/web/.env.production with `send.vibefollow.com`.
  VITE_TRIAL_PARENT_DOMAIN: z.string().min(1).default('send.aifollowups.kaonstudio.uk'),
});

export type WebEnv = z.infer<typeof webEnvSchema>;

export function parseWebEnv(meta: ImportMetaEnv): WebEnv {
  return webEnvSchema.parse({
    VITE_API_URL: meta.VITE_API_URL,
    VITE_TRIAL_PARENT_DOMAIN: meta.VITE_TRIAL_PARENT_DOMAIN,
  });
}
