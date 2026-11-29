import type { FastifyInstance } from 'fastify';
import {
  cloneNameSchema, clonePreviewExample, clonePreviewSourceSchema, maxReferenceBytes, referenceTextSchema,
} from '../../../../packages/contracts/synthesis.ts';
import { referenceUpload } from './reference-upload.ts';
import type { openVoiceLibrary } from '../modules/voices/adapters/sqlite.ts';
import type { createSynthesis } from '../modules/synthesis/public.ts';

export function registerVoiceRoutes(app: FastifyInstance, voices: ReturnType<typeof openVoiceLibrary>,
  synthesis: ReturnType<typeof createSynthesis>, start: () => void) {
  app.get('/api/v1/voices', async () => voices.list());
  app.post('/api/v1/voices/preview', { bodyLimit: maxReferenceBytes }, async (request, reply) => {
    const upload = referenceUpload(request);
    if (upload.error) return reply.code(400).send({ error: upload.error });
    const { id, name, mime, audio } = upload;
    let text: string;
    try {
      text = decodeURIComponent(String(request.headers['x-reference-text'] ?? ''));
    } catch {
      return reply.code(400).send({ error: '参考文字信息无效。' });
    }
    const reference = referenceTextSchema.safeParse(text);
    if (!reference.success) return reply.code(400).send({ error: '请填写参考录音对应的逐字稿。' });
    const source = clonePreviewSourceSchema.safeParse(request.headers['x-preview-source'] ?? 'example');
    if (!source.success) return reply.code(400).send({ error: '请选择有效的试听内容。' });
    const previewText = source.data === 'reference' ? reference.data : clonePreviewExample;
    const saved = voices.find(id);
    const previous = synthesis.find(id);
    if ((previous && (previous.text !== previewText || previous.voiceId !== id || !previous.preview)) ||
      (saved && (saved.name || saved.referenceText !== reference.data || !voices.matchesRecording(saved.assetId, audio)))) {
      return reply.code(409).send({ error: '该试听已关联另一版录音或文字，请重新生成。' });
    }
    if (!saved) voices.create(id, name, mime, audio, reference.data);
    const job = synthesis.submit({
      id, voiceId: id, transcriptId: null, preview: true,
      text: previewText,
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
