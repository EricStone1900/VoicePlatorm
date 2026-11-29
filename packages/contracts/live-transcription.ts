import { z } from 'zod';

export const liveRate = 16_000;
export const liveChunkSamples = 4_000;
export const liveMaxChunks = 15 * 60 * liveRate / liveChunkSamples;

export const liveSnapshot = z.object({
  next: z.number().int().nonnegative(),
  segments: z.array(z.object({ id: z.number().int(), text: z.string() })),
  draft: z.string(),
  error: z.string().optional(),
  saved: z.uuid().optional(),
});

export const liveCommand = z.object({ finish: z.number().int().positive().max(liveMaxChunks) });
