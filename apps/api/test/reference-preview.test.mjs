import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import test from 'node:test';
import Fastify from 'fastify';
import { registerVoiceRoutes } from '../dist/apps/api/src/bootstrap/voice-routes.js';
import { openVoiceLibrary } from '../dist/apps/api/src/modules/voices/adapters/sqlite.js';
import { openLocalStorage } from '../dist/apps/api/src/modules/works/adapters/local-storage.js';

test('clone preview preserves legacy examples and binds retries to the selected preview text', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'reference-preview-'));
  const store = openLocalStorage(directory);
  const voices = openVoiceLibrary(store);
  const jobs = new Map();
  const app = Fastify();
  t.after(async () => {
    await app.close();
    store.close();
    rmSync(directory, { recursive: true, force: true });
  });
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  registerVoiceRoutes(app, voices, {
    submit(request) {
      if (!jobs.has(request.id)) jobs.set(request.id, { ...request, state: 'waiting' });
      return jobs.get(request.id);
    },
    find: id => jobs.get(id),
  }, () => {});
  const id = randomUUID();
  const text = '文'.repeat(1000);
  const preview = (audio, referenceText, source, requestId = id) => app.inject({
    method: 'POST', url: '/api/v1/voices/preview', payload: Buffer.from(audio),
    headers: {
      'content-type': 'application/octet-stream', 'x-request-id': requestId,
      'x-audio-name': 'sample.wav', 'x-voice-authorized': 'yes',
      'x-reference-text': encodeURIComponent(referenceText),
      ...(source ? { 'x-preview-source': source } : {}),
    },
  });
  const legacy = await preview('one', text);
  assert.equal(legacy.statusCode, 202);
  assert.equal(legacy.json().text, '你好，这是语音工作台生成的音色试听。');
  const referenceId = randomUUID();
  const reference = await preview('one', text, 'reference', referenceId);
  assert.equal(reference.statusCode, 202);
  assert.equal(reference.json().text, text);
  assert.equal((await preview('one', text, 'reference', referenceId)).statusCode, 202);
  assert.equal((await preview('one', text, 'example', referenceId)).statusCode, 409);
  assert.equal((await preview('one', text, 'invalid', referenceId)).statusCode, 400);
  assert.equal(voices.find(id).referenceText, text);
  assert.equal((await preview('one', text)).statusCode, 202);
  assert.equal((await preview('two', text)).statusCode, 409);
  assert.equal((await preview('one', '修改过的文字')).statusCode, 409);
  const name = value => app.inject({ method: 'POST', url: '/api/v1/voices/' + id + '/name', payload: { name: value } });
  assert.equal((await name('验收音色')).statusCode, 409);
  jobs.get(id).state = 'completed';
  assert.equal((await name('')).statusCode, 400);
  assert.equal(jobs.get(id).state, 'completed');
  assert.equal((await name('验收音色')).statusCode, 200);
  assert.equal(voices.find(id).name, '验收音色');
});
