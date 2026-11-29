import { z } from 'zod';

export const statusSchema = z.object({ worker: z.enum(['ready', 'unavailable']) });
export const workerPingSchema = z.object({ version: z.literal(1), ok: z.literal(true) });

