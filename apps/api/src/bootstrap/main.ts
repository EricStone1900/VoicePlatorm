import { openVoiceLibrary } from '../modules/voices/adapters/sqlite.ts';
import { openReferenceFiles } from '../modules/voices/adapters/reference-files.ts';
import { registerReferenceRoutes } from './reference-routes.ts';
import { referenceTextSchema } from '../../../../packages/contracts/synthesis.ts';
import { createReferenceTranscriptions, ReferenceTranscriptionRejected, voiceName } from '../modules/voices/public.ts';
import { registerVoiceRoutes } from './voice-routes.ts';
import websocket from '@fastify/websocket';
import { registerLiveRoutes } from './live-routes.ts';
import { livePython } from '../modules/transcription/adapters/live-python.ts';
import { createSynthesis } from '../modules/synthesis/public.ts';
import { pythonSynthesis } from '../modules/synthesis/adapters/python.ts';
import { openSynthesisStorage } from '../modules/synthesis/adapters/sqlite.ts';
import { registerSynthesisRoutes } from './synthesis-routes.ts';
import { createSerialQueue } from '../modules/jobs/public.ts';
import { openJobs } from '../modules/jobs/adapters/sqlite-jobs.ts';
import { homedir } from 'node:os';
import { openLocalStorage } from '../modules/works/adapters/local-storage.ts';
import { dirname, resolve } from 'node:path';
import { serveWeb } from './web.ts';
import { buildApp } from './app.ts';
import { registerTranscriptionRoutes } from './transcription-routes.ts';
import { readAsset } from '../modules/works/public.ts';
import { processTranscription, TranscriptionRejected } from '../modules/transcription/public.ts';
import { pythonInference, pythonTranscription } from '../modules/transcription/adapters/python.ts';

const python = process.env.WORKBENCH_PYTHON ?? resolve('.venv/bin/python');
const worker = resolve('workers/inference/worker.py');
const app = buildApp(pythonInference(python, worker));
await app.register(websocket, { options: { maxPayload: 8_004 } });
app.addHook('onRequest', async (request, reply) => {
  if (!['localhost', '127.0.0.1'].includes(request.hostname)) return reply.code(403).send();
});
const data = openLocalStorage(process.env.WORKBENCH_DATA_DIR ??
  resolve(homedir(), 'Library', 'Application Support', 'Local Voice Workbench'));
const jobs = openJobs(data);
const synthesisStorage = openSynthesisStorage(data);
const voices = openVoiceLibrary(data);
synthesisStorage.recover();
voices.recover();
jobs.recover();
const liveModel = process.env.WORKBENCH_LIVE_ASR_MODEL ?? resolve('.phase1/models/Qwen3-ASR-0.6B-8bit');
const model = process.env.WORKBENCH_ASR_MODEL ?? resolve('.phase1/models/Qwen3-ASR-1.7B-8bit');
const engine = pythonTranscription(python, worker, model, data.mediaPath);
const tts = process.env.WORKBENCH_TTS_MODEL ?? resolve('.phase1/models/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit');
const cloneModel = process.env.WORKBENCH_CLONE_MODEL ?? resolve('.phase1/models/Qwen3-TTS-12Hz-1.7B-Base-8bit');
const preset = pythonSynthesis(python, worker, tts);
const clone = pythonSynthesis(python, worker, cloneModel);
const synthesis = createSynthesis(synthesisStorage, (text, name, id) => {
  const selected = voices.find(id);
  if (selected) return clone(text, name, { path: data.mediaPath(selected.assetId), text: selected.referenceText });
  return preset(text, name);
}, (id, preview) => {
  const selected = voices.find(id);
  return voiceName(id) ?? selected?.name ?? (selected && preview ? '克隆音色' : undefined);
});
const reference = createReferenceTranscriptions(
  openReferenceFiles(resolve(dirname(data.directory), 'reference-staging')),
  async path => {
    try {
      const parsed = referenceTextSchema.safeParse(await engine.transcribeReference(path));
      if (!parsed.success) throw new ReferenceTranscriptionRejected('识别文字超出参考逐字稿限制，请手动填写。');
      return parsed.data;
    } catch (error) {
      if (error instanceof TranscriptionRejected) throw new ReferenceTranscriptionRejected(error.message);
      throw error;
    }
  },
);
const referenceCleanup = setInterval(() => {
  try { reference.prune(); } catch { console.error('Could not clean up temporary reference recordings'); }
}, 30_000).unref();

const sources = [
  () => {
    const job = jobs.next();
    return job && (() => processTranscription(jobs, engine, job));
  },
  () => {
    const job = synthesis.next();
    return job && (() => synthesis.run(job));
  },
  () => {
    const id = reference.next();
    return id ? () => reference.run(id) : undefined;
  },
];
let nextSource = 0;
function nextTask() {
  for (let i = 0; i < sources.length; i++) {
    const index = (nextSource + i) % sources.length;
    const task = sources[index]();
    if (task) {
      nextSource = (index + 1) % sources.length;
      return task;
    }
  }
}
const queue = createSerialQueue(nextTask, task => task(), console.error);
registerLiveRoutes(app, () => {
  const reservation = queue.reserve();
  const engine = livePython(python, worker, liveModel);
  let closed = false;
  return {
    async recognize(pcm) {
      await reservation.ready;
      if (closed) throw new Error('实时识别已结束。');
      return engine.recognize(pcm);
    },
    async close() {
      closed = true;
      try {
        await engine.close();
      } finally {
        await reservation.release();
      }
    },
  };
}, jobs);
registerSynthesisRoutes(app, synthesis, queue.start, synthesisStorage.history);
registerVoiceRoutes(app, voices, synthesis, queue.start);
registerReferenceRoutes(app, reference, queue.start);
registerTranscriptionRoutes(app, jobs, queue.start, data.transcripts, id => readAsset(data.index, data.media, id));
app.addHook('onClose', async () => {
  clearInterval(referenceCleanup);
  await queue.close();
  data.close();
});
serveWeb(app, resolve('apps/web/dist'));
await app.listen({ host: '127.0.0.1', port: Number(process.env.WORKBENCH_PORT ?? 8780) });
queue.start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close(); });
}

