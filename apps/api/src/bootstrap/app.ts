import Fastify from 'fastify';
import { getStatus, type InferenceStatus } from '../modules/transcription/public.ts';
import { statusSchema } from '../../../../packages/contracts/status.ts';

export function buildApp(inference: InferenceStatus) {
  const app = Fastify();
  app.get('/api/v1/status', async (_request, reply) => {
    const status = statusSchema.parse(await getStatus(inference));
    return reply.code(status.worker === 'ready' ? 200 : 503).send(status);
  });
  return app;
}

