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
app.addHook('onRequest', async (request, reply) => {
  if (!['localhost', '127.0.0.1'].includes(request.hostname)) return reply.code(403).send();
});
const data = openLocalStorage(process.env.WORKBENCH_DATA_DIR ??
  resolve(homedir(), 'Library', 'Application Support', 'Local Voice Workbench'));
const jobs = openJobs(data);
const synthesisStorage = openSynthesisStorage(data);
synthesisStorage.recover();
jobs.recover();
const model = process.env.WORKBENCH_ASR_MODEL ?? resolve('.phase1/models/Qwen3-ASR-1.7B-8bit');
const engine = pythonTranscription(python, worker, model, data.mediaPath);
const tts = process.env.WORKBENCH_TTS_MODEL ?? resolve('.phase1/models/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit');
const synthesis = createSynthesis(synthesisStorage, pythonSynthesis(python, worker, tts));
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
registerSynthesisRoutes(app, synthesis, queue.start, synthesisStorage.history);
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

