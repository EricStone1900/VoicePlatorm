import { voiceName } from '../../voices/public.ts';

export interface Request {
  id: string;
  text: string;
  voiceId: string;
  transcriptId: string | null;
  preview: boolean;
}

export interface SynthesisJob extends Request {
  voiceName: string;
  state: 'waiting' | 'running' | 'completed' | 'failed';
  error: string | null;
}

export interface SynthesisRepository {
  find(id: string): SynthesisJob | undefined;
  next(): SynthesisJob | undefined;
  put(job: SynthesisJob): void;
  complete(job: SynthesisJob, audio: Uint8Array): void;
  readAudio(id: string): Uint8Array | undefined;
}

export class SynthesisConflict extends Error {}
export class SynthesisRejected extends Error {}

export function createSynthesis(
  repository: SynthesisRepository,
  synthesize: (text: string, voice: string, voiceId: string) => Promise<Uint8Array>,
  resolveVoice: (id: string, preview: boolean) => string | undefined = voiceName,
) {
  return {
    ...repository,
    submit(request: Request) {
      const previous = repository.find(request.id);
      if (previous) {
        if (previous.text !== request.text || previous.voiceId !== request.voiceId ||
          previous.transcriptId !== request.transcriptId || previous.preview !== request.preview) {
          throw new SynthesisConflict();
        }
        return previous;
      }
      const name = resolveVoice(request.voiceId, request.preview);
      if (!name) throw new SynthesisRejected('找不到所选音色。');
      const job: SynthesisJob = { ...request, voiceName: name, state: 'waiting', error: null };
      repository.put(job);
      return job;
    },
    retry(id: string) {
      const previous = repository.find(id);
      if (previous?.state !== 'failed') return previous;
      const job: SynthesisJob = { ...previous, state: 'waiting', error: null };
      repository.put(job);
      return job;
    },
    async run(job: SynthesisJob) {
      repository.put({ ...job, state: 'running' });
      try {
        const audio = await synthesize(job.text, job.voiceName, job.voiceId);
        repository.complete({ ...job, state: 'completed' }, audio);
      } catch (error) {
        repository.put({ ...job, state: 'failed', error: error instanceof SynthesisRejected
          ? error.message : '配音失败，请检查本地模型后重试。' });
      }
    },
  };
}
