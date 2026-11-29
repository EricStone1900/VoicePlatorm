import { z } from 'zod';

export const maxAudioBytes = 32 * 1024 * 1024;
export const audioTypes: Readonly<Record<string, string>> = {
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
};

export function audioType(name: string) {
  const extension = /\.([^.]+)$/.exec(name)?.[1].toLowerCase() ?? '';
  return Object.hasOwn(audioTypes, extension) ? audioTypes[extension] : undefined;
}

export const jobIdSchema = z.uuid();
export const jobSchema = z.object({
  id: jobIdSchema,
  assetId: jobIdSchema,
  name: z.string(),
  state: z.enum(['waiting', 'running', 'completed', 'failed']),
  text: z.string().nullable(),
  error: z.string().nullable(),
  originalRemoved: z.boolean().optional(),
});
export type TranscriptionJob = z.infer<typeof jobSchema>;

export const workerTranscriptionSchema = z.discriminatedUnion('ok', [
  z.object({ version: z.literal(1), ok: z.literal(true), text: z.string().trim().min(1) }),
  z.object({ version: z.literal(1), ok: z.literal(false), error: z.string() }),
]);

export const transcriptEditSchema = z.object({
  text: z.string().trim().min(1).max(100_000),
  previous: z.string().max(100_000),
});
