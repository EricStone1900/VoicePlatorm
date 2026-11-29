import type { FastifyInstance } from 'fastify';
import { synthesisRequestSchema } from '../../../../packages/contracts/synthesis.ts';
import { SynthesisConflict, SynthesisRejected, type createSynthesis, type SynthesisJob } from '../modules/synthesis/public.ts';

type Synthesis = ReturnType<typeof createSynthesis>;
type Params = { Params: { id: string } };

export function registerSynthesisRoutes(
  app: FastifyInstance, synthesis: Synthesis, start: () => void, history: () => SynthesisJob[],
) {
  app.get('/api/v1/syntheses', async () => history());
  app.post('/api/v1/syntheses', async (request, reply) => {
    const parsed = synthesisRequestSchema.safeParse(request.body);
    if (!parsed.success) return reply.code(400).send({ error: '请填写配音文字并选择音色。' });
    const input = parsed.data.preview ? {
      ...parsed.data, text: '你好，这是语音工作台的音色试听。', transcriptId: null,
    } : parsed.data;
    try {
      const job = synthesis.submit(input);
      start();
      return reply.code(202).send(job);
    } catch (error) {
      if (error instanceof SynthesisConflict) return reply.code(409).send({ error: '请求已绑定到其他配音。' });
      if (error instanceof SynthesisRejected) return reply.code(400).send({ error: error.message });
      throw error;
    }
  });

  app.get<Params>('/api/v1/syntheses/:id', async (request, reply) => {
    return synthesis.find(request.params.id) ?? reply.code(404).send({ error: '找不到配音任务。' });
  });
  app.post<Params>('/api/v1/syntheses/:id/retry', async (request, reply) => {
    if (request.headers['x-workbench-action'] !== 'retry') return reply.code(400).send();
    const job = synthesis.retry(request.params.id);
    if (!job) return reply.code(404).send();
    start();
    return job;
  });
  app.get<Params>('/api/v1/syntheses/:id/audio', async (request, reply) => {
    const audio = synthesis.readAudio(request.params.id);
    if (!audio) return reply.code(404).send();
    return reply.type('audio/wav').header('X-Content-Type-Options', 'nosniff').send(Buffer.from(audio));
  });
}
