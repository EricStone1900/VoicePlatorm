import type { FastifyInstance } from 'fastify';
import { liveCommand, liveRate } from '../../../../packages/contracts/live-transcription.ts';
import type { Job, Upload } from '../modules/jobs/public.ts';
import { jobIdSchema } from '../../../../packages/contracts/transcription.ts';
import { createLiveSession, type LiveEngine } from '../modules/transcription/public.ts';

function makeWave(pcm: Buffer) {
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcm.length, 4);
  header.write('WAVEfmt ', 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(liveRate, 24);
  header.writeUInt32LE(liveRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([header, pcm]);
}

export function registerLiveRoutes(app: FastifyInstance, engine: () => LiveEngine, jobs: {
  find(id: string): Job | undefined;
  saveLive(upload: Upload, text: string): Job;
}) {
  type Session = ReturnType<typeof createLiveSession>;
  let entry: { id: string; session: Session; disconnect?: ReturnType<typeof setTimeout>; connected: boolean; result?: Promise<void>; saved?: string; error?: string } | undefined;

  function dispose() {
    if (!entry) return;
    clearTimeout(entry.disconnect);
    const retired = entry;
    entry = undefined;
    return retired.session.close();
  }

  app.get<{ Params: { id: string } }>('/api/v1/live/:id', {
    websocket: true,
    async preValidation(request, reply) {
      const expected = 'http://' + request.headers.host;
      if (request.headers.origin !== expected || !jobIdSchema.safeParse(request.params.id).success) {
        return reply.code(403).send();
      }
    },
  }, (socket, request) => {
    const id = request.params.id;
    if (jobs.find(id)?.state === 'completed') {
      socket.send(JSON.stringify({ next: 0, segments: [], draft: '', saved: id }));
      socket.close(1000);
      return;
    }
    if (entry && (entry.id !== id || entry.connected)) {
      socket.send(JSON.stringify({ next: 0, segments: [], draft: '', error: '已有实时录音正在进行。' }));
      socket.close(1008);
      return;
    }
    entry ??= { id, session: createLiveSession(engine()), connected: false };
    const connection = entry;
    clearTimeout(connection.disconnect);
    connection.connected = true;
    const publish = () => {
      if (socket.readyState !== socket.OPEN) return;
      socket.send(JSON.stringify({
        ...connection.session.snapshot(), saved: connection.saved, error: connection.error ?? connection.session.snapshot().error,
      }));
      if (connection.saved) socket.close(1000);
    };
    const unsubscribe = connection.session.subscribe(publish);
    socket.on('error', () => socket.terminate());
    socket.on('close', () => {
      unsubscribe();
      if (entry !== connection) return;
      connection.connected = false;
      if (connection.saved) { void dispose(); return; }
      connection.disconnect = setTimeout(() => void dispose(), 30_000).unref();
    });
    socket.on('message', (data: unknown, binary: boolean) => {
      if (!binary && Buffer.isBuffer(data) && data.toString() === 'stop') {
        void dispose();
        socket.close(1000);
        return;
      }
      if (!binary && Buffer.isBuffer(data)) {
        let command;
        try { command = liveCommand.safeParse(JSON.parse(data.toString())); } catch {}
        if (!command?.success) { socket.close(1008, 'Invalid finish command'); return; }
        if (command.data.finish !== connection.session.snapshot().next) {
          socket.close(1008, 'Unconfirmed audio');
          return;
        }
        connection.result ??= connection.session.finish(command.data.finish).then(({ pcm, text }) => {
          jobs.saveLive({
            id, name: '实时录音-' + new Date().toISOString().replaceAll(':', '-') + '.wav',
            mime: 'audio/wav', content: makeWave(pcm),
          }, text);
          connection.saved = id;
        }).catch(error => {
          connection.error = error instanceof Error ? error.message : '保存实时录音失败。';
        }).finally(() => {
          connection.session.notify();
          if (connection.saved && !connection.connected && entry === connection) void dispose();
        });
        return;
      }
      if (!binary || !Buffer.isBuffer(data) || data.length <= 4 || data.length > 8_004) {
        socket.close(1008, 'Invalid audio packet');
        return;
      }
      try {
        const next = connection.session.snapshot().next;
        connection.session.ingest(data.readUInt32LE(0), data.subarray(4));
        if (connection.session.snapshot().next === next) publish();
      } catch {
        socket.close(1008, 'Invalid audio sequence');
      }
    });
    publish();
  });
  app.addHook('onClose', async () => { await dispose(); });
}
