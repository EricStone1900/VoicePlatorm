import { z } from 'zod';

export const voiceSchema = z.union([z.enum(['vivian', 'ryan']), z.uuid()]);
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

export const namedVoiceSchema = z.object({ id: z.uuid(), name: z.string().min(1) });
export const cloneNameSchema = z.string().trim().min(1).max(60);
export const referenceTextSchema = z.string().trim().min(1).max(1000);
export const maxReferenceBytes = 8 * 1024 * 1024;
export const clonePreviewSourceSchema = z.enum(['reference', 'example']);
export const clonePreviewExample = '你好，这是语音工作台生成的音色试听。';
