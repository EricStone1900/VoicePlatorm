import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { workerTranscriptionSchema } from '../../../../../../packages/contracts/transcription.ts';import { TranscriptionRejected } from '../application/transcribe.ts';import { workerPingSchema } from '../../../../../../packages/contracts/status.ts';
import type { InferenceStatus } from '../application/get-status.ts';

const run = promisify(execFile);

export function pythonInference(python: string, worker: string): InferenceStatus {
  return {
    async ping() {
      const { stdout } = await run(python, [worker, 'ping'], { timeout: 5000 });
      workerPingSchema.parse(JSON.parse(stdout));
    },
  };
}


export function pythonTranscription(python: string, worker: string, model: string, mediaPath: (id: string) => string) {
  return {
    async transcribe(assetId: string) {
      const { stdout } = await run(python, [worker, 'transcribe', model, mediaPath(assetId)], {
        timeout: 300_000,
        maxBuffer: 4 * 1024 * 1024,
      });
      const result = workerTranscriptionSchema.parse(JSON.parse(stdout));
      if (!result.ok) throw new TranscriptionRejected(result.error);
      return result.text;
    },
  };
}
