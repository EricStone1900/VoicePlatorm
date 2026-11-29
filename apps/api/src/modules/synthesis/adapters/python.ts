import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { SynthesisRejected } from '../application/synthesis.ts';

const run = promisify(execFile);
const response = z.discriminatedUnion('ok', [
  z.object({ version: z.literal(1), ok: z.literal(true) }),
  z.object({ version: z.literal(1), ok: z.literal(false), error: z.string() }),
]);

export function pythonSynthesis(python: string, worker: string, model: string) {
  return async (text: string, voice: string, reference?: { path: string; text: string }) => {
    const directory = await mkdtemp(join(tmpdir(), 'workbench-tts-'));
    try {
      const output = join(directory, 'voice.wav');
      const pending = run(python, [worker, 'synthesize', model, output], { timeout: 300_000 });
      pending.child.stdin?.on('error', () => {});
      pending.child.stdin?.end(JSON.stringify({ text, voice, reference }));
      const result = response.parse(JSON.parse((await pending).stdout));
      if (!result.ok) throw new SynthesisRejected(result.error);
      return await readFile(output);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  };
}
