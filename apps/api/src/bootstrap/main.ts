import { openVoiceLibrary } from '../modules/voices/adapters/sqlite.ts';
import { voiceName } from '../modules/voices/public.ts';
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
import { resolve } from 'node:path';
import { serveWeb } from './web.ts';
import { buildApp } from './app.ts';
import { registerTranscriptionRoutes } from './transcription-routes.ts';
import { readAsset } from '../modules/works/public.ts';
import { processTranscription } from '../modules/transcription/public.ts';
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
let preferSynthesis = false;
function nextTask() {
  const transcriptionJob = jobs.next();
  const synthesisJob = synthesis.next();
  if (synthesisJob && (preferSynthesis || !transcriptionJob)) {
    preferSynthesis = false;
    return () => synthesis.run(synthesisJob);
  }
  if (transcriptionJob) {
    preferSynthesis = true;
    return () => processTranscription(jobs, engine, transcriptionJob);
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
registerTranscriptionRoutes(app, jobs, queue.start, data.transcripts, id => readAsset(data.index, data.media, id));
app.addHook('onClose', async () => {
  await queue.close();
  data.close();
});
serveWeb(app, resolve('apps/web/dist'));
await app.listen({ host: '127.0.0.1', port: Number(process.env.WORKBENCH_PORT ?? 8780) });
queue.start();

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => { void app.close(); });
}

