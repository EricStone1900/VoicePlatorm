import type { Job, JobSubmissions } from '../../jobs/public.ts';

export interface TranscriptionEngine {
  transcribe(assetId: string): Promise<string>;
}

export class TranscriptionRejected extends Error {}

export async function processTranscription(jobs: JobSubmissions, engine: TranscriptionEngine, job: Job) {
  if (!jobs.claim(job.id)) return;
  try {
    const text = await engine.transcribe(job.assetId);
    jobs.complete(job.id, text);
  } catch (error) {
    jobs.fail(job.id, error instanceof TranscriptionRejected
      ? error.message
      : '本地转写失败。请检查模型与运行环境后重试。');
  }
}
