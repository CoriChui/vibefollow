import { z } from 'zod';

export const OnboardingImportExtraction = z
  .object({
    product_name: z.string().min(1),
    value_prop: z.string().min(1),
    tariffs: z.array(
      z
        .object({
          name: z.string().min(1),
          price: z.string().optional(),
          summary: z.string().min(1),
        })
        .strict(),
    ),
    features: z.array(
      z
        .object({
          name: z.string().min(1),
          summary: z.string().min(1),
        })
        .strict(),
    ),
  })
  .strict();

export type OnboardingImportExtraction = z.infer<typeof OnboardingImportExtraction>;
