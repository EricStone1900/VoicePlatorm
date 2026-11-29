import type { FastifyInstance } from 'fastify';
import { audioType, jobIdSchema, maxAudioBytes, transcriptEditSchema } from '../../../../packages/contracts/transcription.ts';
import { RequestConflict, type JobSubmissions } from '../modules/jobs/public.ts';
import type { Asset, TranscriptEdits } from '../modules/works/public.ts';

export function registerTranscriptionRoutes(
  app: FastifyInstance,
  jobs: JobSubmissions,
  start: () => void,
  transcripts: TranscriptEdits,
  readAudio: (id: string) => (Asset & { content: Uint8Array }) | undefined,
) {
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: maxAudioBytes },
    (_request, body, done) => done(null, body));

  app.post('/api/v1/transcriptions', { bodyLimit: maxAudioBytes }, async (request, reply) => {
    const id = jobIdSchema.safeParse(request.headers['x-request-id']);
    let name = '';
    try {
      const encoded = request.headers['x-audio-name'];
      if (typeof encoded === 'string') name = decodeURIComponent(encoded);
    } catch {
      return reply.code(400).send({ error: '音频文件名无效。' });
    }
    const mime = audioType(name);
    if (!id.success || !mime || name.length > 255 || !Buffer.isBuffer(request.body) || !request.body.length) {
      return reply.code(400).send({ error: '请选择有效的 WAV、MP3 或 FLAC 文件。' });
    }
    try {
      const job = jobs.submit({ id: id.data, name, mime, content: request.body });
      start();
      return reply.code(202).send(job);
    } catch (error) {
      if (error instanceof RequestConflict) return reply.code(409).send({ error: error.message });
      throw error;
    }
  });

  app.post<{ Params: { id: string } }>('/api/v1/transcriptions/:id/retry', async (request, reply) => {
    if (request.headers['x-workbench-action'] !== 'retry') {
      return reply.code(400).send({ error: '无效的重试请求。' });
    }
    const job = jobs.retry(request.params.id);
    if (!job) return reply.code(404).send({ error: '找不到这条转写记录。' });
    start();
    return reply.send(job);
  });

  app.get('/api/v1/transcriptions', async () => jobs.list());
  app.get<{ Params: { id: string } }>('/api/v1/transcriptions/:id', async (request, reply) => {
    const job = jobs.find(request.params.id);
    return job ?? reply.code(404).send({ error: '找不到这条转写记录。' });
  });
  app.put<{ Params: { id: string } }>('/api/v1/transcriptions/:id/text', async (request, reply) => {
    const edit = transcriptEditSchema.safeParse(request.body);
    if (!edit.success) return reply.code(400).send({ error: '请输入 1 至 100000 字的文稿。' });
    const result = transcripts.saveEdit(request.params.id, edit.data.previous, edit.data.text);
    if (result === 'missing') return reply.code(404).send({ error: '找不到可编辑的文稿。' });
    if (result === 'conflict') return reply.code(409).send({ error: '文稿已在另一页面更新，请先核对保存版。' });
    return reply.send(jobs.find(request.params.id));
  });
  app.delete<{ Params: { id: string } }>('/api/v1/transcriptions/:id/audio', async (request, reply) => {
    if (request.headers['x-workbench-action'] !== 'remove-original') return reply.code(400).send();
    const job = jobs.removeOriginal(request.params.id);
    return job ?? reply.code(404).send({ error: '找不到可移除原声的记录。' });
  });
  app.get<{ Params: { id: string } }>('/api/v1/transcriptions/:id/audio', async (request, reply) => {
    const job = jobs.find(request.params.id);
    const asset = job?.state === 'completed' && !job.originalRemoved && readAudio(job.assetId);
    if (!asset) return reply.code(404).send({ error: '找不到原声。' });
    return reply.type(asset.mime).header('X-Content-Type-Options', 'nosniff').send(Buffer.from(asset.content));
  });
}
