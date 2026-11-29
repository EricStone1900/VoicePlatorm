import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout } from 'node:timers/promises';
import test from 'node:test';
import { openLocalStorage } from '../dist/apps/api/src/modules/works/adapters/local-storage.js';
import { openJobs } from '../dist/apps/api/src/modules/jobs/adapters/sqlite-jobs.js';
import { createSerialQueue } from '../dist/apps/api/src/modules/jobs/public.js';
import { processTranscription } from '../dist/apps/api/src/modules/transcription/public.js';

async function expectState(jobs, id, state) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (jobs.find(id).state === state) return;
    await setTimeout(10);
  }
  assert.equal(jobs.find(id).state, state);
}

test('only one job runs at once and a failed job can reuse its audio and ID', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'voice-queue-'));
  const store = openLocalStorage(directory);
  const jobs = openJobs(store);
  const upload = { name: 'voice.wav', mime: 'audio/wav', content: Buffer.from('sample') };
  const first = jobs.submit({ ...upload, id: 'first' });
  const second = jobs.submit({ ...upload, id: 'second' });
  const firstResult = Promise.withResolvers();
  let secondAttempts = 0;
  const order = [];
  const engine = {
    async transcribe(assetId) {
      order.push(assetId);
      if (assetId === first.assetId) return firstResult.promise;
      if (++secondAttempts === 1) throw new Error('Temporary error');
      return '第二段文字';
    },
  };
  const errors = [];
  const queue = createSerialQueue(jobs.next, job => processTranscription(jobs, engine, job), error => errors.push(error));
  t.after(async () => {
    firstResult.resolve('第一段文字');
    await queue.close();
    store.close();
    rmSync(directory, { recursive: true });
  });
  queue.start();
  queue.start();
  await expectState(jobs, first.id, 'running');
  assert.equal(jobs.find(second.id).state, 'waiting');
  firstResult.resolve('第一段文字');
  await expectState(jobs, second.id, 'failed');
  assert.equal(jobs.find(first.id).text, '第一段文字');
  assert.equal(jobs.find(second.id).text, null);
  assert.equal(jobs.retry(second.id).assetId, second.assetId);
  queue.start();
  await expectState(jobs, second.id, 'completed');
  assert.equal(jobs.find(second.id).text, '第二段文字');
  assert.deepEqual(order, [first.assetId, second.assetId, second.assetId]);
  assert.deepEqual(errors, []);
});

test('live reservation waits for an in-flight job and blocks subsequent jobs until released', async () => {
  const first = Promise.withResolvers();
  const executed = [];
  const pending = ['first', 'second'];
  const errors = [];
  const queue = createSerialQueue(
    () => pending.shift(),
    async job => {
      executed.push(job);
      if (job === 'first') await first.promise;
    },
    error => errors.push(error),
  );
  queue.start();
  await new Promise(resolve => setImmediate(resolve));
  const live = queue.reserve();
  first.resolve();
  await live.ready;
  queue.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(executed, ['first']);
  await live.release();
  await new Promise(resolve => setImmediate(resolve));
  await queue.close();
  assert.deepEqual(executed, ['first', 'second']);
  assert.deepEqual(errors, []);
});
