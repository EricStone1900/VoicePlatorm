import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';
import Fastify from 'fastify';
import { referenceUpload } from '../dist/apps/api/src/bootstrap/reference-upload.js';

test('reference intake rejects unapproved, unsupported, empty and oversized recordings', async t => {
  const app = Fastify({ bodyLimit: 9 * 1024 * 1024 });
  t.after(() => app.close());
  app.addContentTypeParser('application/octet-stream', { parseAs: 'buffer' }, (_request, body, done) => done(null, body));
  app.post('/', async (request, reply) => {
    const result = referenceUpload(request);
    return result.error ? reply.code(400).send(result) : reply.code(202).send({ mime: result.mime });
  });
  const upload = (name, payload, authorized = 'yes') => app.inject({
    method: 'POST', url: '/', payload,
    headers: {
      'content-type': 'application/octet-stream',
      'x-audio-name': name, 'x-request-id': randomUUID(), 'x-voice-authorized': authorized,
    },
  });
  for (const name of ['sample.wav', 'sample.mp3', 'sample.flac']) {
    assert.equal((await upload(name, Buffer.from([1, 2]))).statusCode, 202);
  }
  for (const [name, contents, authorized] of [
    ['sample.wav', Buffer.from([1]), 'no'],
    ['sample.aac', Buffer.from([1]), 'yes'],
    ['sample.wav', Buffer.alloc(0), 'yes'],
    ['sample.wav', Buffer.alloc(8 * 1024 * 1024 + 1), 'yes'],
  ]) {
    assert.equal((await upload(name, contents, authorized)).statusCode, 400);
  }
});
