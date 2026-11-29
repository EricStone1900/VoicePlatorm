import { z } from 'zod';

export const voiceSchema = z.enum(['vivian', 'ryan']);
export const presetVoices = [
  { id: 'vivian', name: 'Vivian' },
  { id: 'ryan', name: 'Ryan' },
] as const;
export const maxSynthesisText = 1000;
export const synthesisRequestSchema = z.object({
  id: z.uuid(),
  text: z.string().trim().min(1).max(maxSynthesisText),
  voiceId: voiceSchema,
  transcriptId: z.uuid().nullable(),
  preview: z.boolean(),
});
export const synthesisJobSchema = synthesisRequestSchema.extend({
  voiceName: z.string(),
  state: z.enum(['waiting', 'running', 'completed', 'failed']),
  error: z.string().nullable(),
});
export type SynthesisRequest = z.infer<typeof synthesisRequestSchema>;
export type SynthesisJob = z.infer<typeof synthesisJobSchema>;
export type VoiceId = z.infer<typeof voiceSchema>;
