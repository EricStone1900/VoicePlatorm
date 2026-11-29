import { createReadStream, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';

export function serveWeb(app: FastifyInstance, directory: string) {
  const index = join(directory, 'index.html');
  if (!existsSync(index)) return;
  app.get('/', (_request, reply) => reply.type('text/html').send(createReadStream(index)));
  const assets = join(directory, 'assets');
  for (const file of readdirSync(assets)) {
    const type = file.endsWith('.js') ? 'text/javascript' : 'text/css';
    app.get('/assets/' + file, (_request, reply) => {
      return reply.type(type).send(createReadStream(join(assets, file)));
    });
  }
}
