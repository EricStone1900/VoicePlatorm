import type { FastifyInstance } from 'fastify';
import { cloneNameSchema, maxReferenceBytes, referenceTextSchema } from '../../../../packages/contracts/synthesis.ts';
import { audioType, jobIdSchema } from '../../../../packages/contracts/transcription.ts';
import type { openVoiceLibrary } from '../modules/voices/adapters/sqlite.ts';
import type { createSynthesis } from '../modules/synthesis/public.ts';

export function registerVoiceRoutes(app: FastifyInstance, voices: ReturnType<typeof openVoiceLibrary>,
  synthesis: ReturnType<typeof createSynthesis>, start: () => void) {
  app.get('/api/v1/voices', async () => voices.list());
  app.post('/api/v1/voices/preview', { bodyLimit: maxReferenceBytes }, async (request, reply) => {
    const id = jobIdSchema.safeParse(request.headers['x-request-id']);
    let name: string;
    let text: string;
    try {
      name = decodeURIComponent(String(request.headers['x-audio-name'] ?? ''));
      text = decodeURIComponent(String(request.headers['x-reference-text'] ?? ''));
    } catch {
      return reply.code(400).send({ error: '参考音频信息无效。' });
    }
    const mime = audioType(name);
    const reference = referenceTextSchema.safeParse(text);
    if (!id.success || !reference.success || !mime || name.length > 255 ||
      !Buffer.isBuffer(request.body) || !request.body.length || request.body.length > maxReferenceBytes ||
      request.headers['x-voice-authorized'] !== 'yes') {
      return reply.code(400).send({ error: '请提供有效的参考音频、对应文字，并确认你有权使用录音。' });
    }
    const saved = voices.find(id.data);
    if (!saved) voices.create(id.data, name, mime, request.body, reference.data);
    else if (saved.name || saved.referenceText !== reference.data) return reply.code(409).send();
    const job = synthesis.submit({
      id: id.data, voiceId: id.data, transcriptId: null, preview: true,
      text: '你好，这是语音工作台生成的音色试听。',
    });
    start();
    return reply.code(202).send(job);
  });
  app.post<{ Params: { id: string }; Body: { name?: unknown } }>('/api/v1/voices/:id/name', async (request, reply) => {
    const name = cloneNameSchema.safeParse(request.body?.name);
    if (!name.success) return reply.code(400).send({ error: '请输入 1 至 60 字的音色名称。' });
    const existing = voices.find(request.params.id);
    if (existing?.name === name.data) return { id: existing.id, name: existing.name };
    const preview = synthesis.find(request.params.id);
    if (!existing || existing.name || !preview?.preview || preview.state !== 'completed' || preview.voiceId !== existing.id) {
      return reply.code(409).send({ error: '请先完成本次音色试听。' });
    }
    return voices.save(existing.id, name.data);
  });
}
