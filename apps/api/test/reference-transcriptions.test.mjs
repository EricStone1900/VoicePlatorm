import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import Fastify from 'fastify';
import { registerReferenceRoutes } from '../dist/apps/api/src/bootstrap/reference-routes.js';
import { openReferenceFiles } from '../dist/apps/api/src/modules/voices/adapters/reference-files.js';
import { createReferenceTranscriptions, ReferenceTranscriptionRejected } from '../dist/apps/api/src/modules/voices/public.js';

test('reference endpoint exposes isolated task state, deduplicates and recovers staging', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'reference-task-'));
  const staging = join(directory, 'references');
  const media = join(directory, 'permanent.wav');
  writeFileSync(media, 'keep');
  let time = 0;
  const pending = Promise.withResolvers();
  let calls = 0;
  const jobs = createReferenceTranscriptions(openReferenceFiles(staging), async path => {
    calls++;
    assert.equal(readFileSync(path, 'utf8'), 'reference');
    if (calls === 2) throw new ReferenceTranscriptionRejected('没有识别到清晰语音。');
    return pending.promise;
  }, () => time);
  let queued = 0;
  const app = Fastify();
  t.after(async () => {
    await app.close();
    rmSync(directory, { recursive: true, force: true });
  });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  registerReferenceRoutes(app, jobs, () => { queued++; });
  const path = '/api/v1/voices/reference-transcriptions';
  const post = (id, payload = 'reference') => app.inject({
    method: 'POST', url: path, payload,
    headers: { 'content-type': 'application/octet-stream', 'x-request-id': id, 'x-audio-name': 'clip.wav', 'x-voice-authorized': 'yes' },
  });
  const get = id => app.inject(path + '/' + id);
  const first = randomUUID();
  assert.equal((await post(first)).statusCode, 202);
  assert.deepEqual((await post(first)).json(), { id: first, state: 'waiting' });
  assert.equal((await post(first, 'other')).statusCode, 409);
  assert.equal(jobs.next(), first);
  const execution = jobs.run(first);
  assert.equal((await get(first)).json().state, 'running');
  pending.resolve('参考录音。');
  await execution;
  assert.deepEqual((await get(first)).json(), { id: first, state: 'completed', text: '参考录音。' });
  assert(!existsSync(join(staging, first + '.audio')));

  const failed = randomUUID();
  await post(failed);
  await jobs.run(failed);
  assert.match((await get(failed)).json().error, /清晰语音/);
  assert(!existsSync(join(staging, failed + '.audio')));
  const expired = randomUUID();
  await post(expired);
  time += 10 * 60_000;
  jobs.prune();
  assert.equal((await get(first)).statusCode, 404);
  assert.equal((await get(expired)).statusCode, 404);
  assert(!existsSync(join(staging, expired + '.audio')));

  const interrupted = randomUUID();
  await post(interrupted);
  openReferenceFiles(staging);
  assert(!existsSync(join(staging, interrupted + '.audio')));
  assert.equal(readFileSync(media, 'utf8'), 'keep');
  assert.equal(queued, 5);
});
