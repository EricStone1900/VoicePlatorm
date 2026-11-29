import type { FastifyRequest } from 'fastify';
import { maxReferenceBytes } from '../../../../packages/contracts/synthesis.ts';
import { audioType, jobIdSchema } from '../../../../packages/contracts/transcription.ts';

export function referenceUpload(request: FastifyRequest) {
  if (request.headers['x-voice-authorized'] !== 'yes') return { error: '请确认你有权使用这段录音。' } as const;
  const id = jobIdSchema.safeParse(request.headers['x-request-id']);
  let name: string;
  try {
    name = decodeURIComponent(String(request.headers['x-audio-name'] ?? ''));
  } catch {
    return { error: '参考录音文件名无效。' } as const;
  }
  const mime = audioType(name);
  if (!id.success || !mime || name.length > 255) {
    return { error: '请选择 WAV、MP3 或 FLAC 参考录音。' } as const;
  }
  if (!Buffer.isBuffer(request.body) || !request.body.length || request.body.length > maxReferenceBytes) {
    return { error: '请选择非空且不超过 8 MB 的参考录音。' } as const;
  }
  return { id: id.data, name, mime, audio: request.body };
}
