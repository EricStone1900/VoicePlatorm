import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { maxReferenceBytes } from '../../../../packages/contracts/synthesis.ts';
import { ReferenceConflict, ReferenceQueueFull, type createReferenceTranscriptions } from '../modules/voices/public.ts';
import { referenceUpload } from './reference-upload.ts';

export function registerReferenceRoutes(app: FastifyInstance,
  jobs: ReturnType<typeof createReferenceTranscriptions>, start: () => void) {
  app.post('/api/v1/voices/reference-transcriptions', { bodyLimit: maxReferenceBytes }, async (request, reply) => {
    const upload = referenceUpload(request);
    if (upload.error) return reply.code(400).send({ error: upload.error });
    const { id, audio } = upload;
    try {
      const result = jobs.submit(id, createHash('sha256').update(audio).digest('hex'), audio);
      start();
      return reply.code(202).send(result);
    } catch (error) {
      if (error instanceof ReferenceConflict) return reply.code(409).send({ error: '该请求已关联另一段录音。' });
      if (error instanceof ReferenceQueueFull) {
        return reply.code(429).send({ error: '参考转写任务较多，请稍后重试或手动填写。' });
      }
      return reply.code(500).send({ error: '暂时无法保存参考录音，请重试或手动填写。' });
    }
  });
  app.get<{ Params: { id: string } }>('/api/v1/voices/reference-transcriptions/:id', async (request, reply) => {
    return jobs.find(request.params.id) ?? reply.code(404).send({ error: '参考转写已过期，请重试。' });
  });
}
