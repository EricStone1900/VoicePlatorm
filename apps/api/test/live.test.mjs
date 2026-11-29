import test from 'node:test';
import assert from 'node:assert/strict';
import { createLiveSession } from '../dist/apps/api/src/modules/transcription/public.js';

const silence = Buffer.alloc(8000);
const speech = Buffer.alloc(8000);
for (let i = 0; i < speech.length; i += 2) speech.writeInt16LE(2000, i);

test('partial captions revise while finalized captions and acknowledgments remain stable', async () => {
  const captions = ['临时一', '临时二', '第一段', '下一段临时'];
  const session = createLiveSession({ async recognize() { return captions.shift(); }, close() {} });
  const wait = () => new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 4; i++) session.ingest(i, speech);
  await wait();
  assert.equal(session.snapshot().draft, '临时一');
  session.ingest(3, speech);
  assert.throws(() => session.ingest(5, speech), /序号/);
  assert.equal(session.snapshot().next, 4);
  for (let i = 4; i < 12; i++) session.ingest(i, speech);
  await wait();
  assert.equal(session.snapshot().draft, '临时二');
  for (let i = 12; i < 17; i++) session.ingest(i, silence);
  await wait();
  assert.deepEqual(session.snapshot().segments, [{ id: 0, text: '第一段' }]);
  for (let i = 17; i < 21; i++) session.ingest(i, speech);
  await wait();
  assert.equal(session.snapshot().draft, '下一段临时');
  assert.deepEqual(session.snapshot().segments, [{ id: 0, text: '第一段' }]);
  session.close();
});

test('short speech shows a provisional caption before finalizing, even if recognition finishes after the pause', async () => {
  const preview = Promise.withResolvers();
  const final = Promise.withResolvers();
  const outputs = [preview, final];
  const session = createLiveSession({ recognize() { return outputs.shift().promise; }, close() {} });
  const wait = () => new Promise(resolve => setImmediate(resolve));
  for (let i = 0; i < 3; i++) session.ingest(i, speech);
  for (let i = 3; i < 8; i++) session.ingest(i, silence);
  preview.resolve('第一句');
  await wait();
  assert.equal(session.snapshot().draft, '第一句');
  assert.equal(session.snapshot().segments.length, 0);
  final.resolve('第一句话。');
  await wait();
  assert.equal(session.snapshot().draft, '');
  assert.deepEqual(session.snapshot().segments, [{ id: 0, text: '第一句话。' }]);
  session.close();
});

test('finish drains an in-flight preview, preserves a short final packet, and requires all audio', async () => {
  const preview = Promise.withResolvers();
  const observed = [];
  const session = createLiveSession({
    recognize(audio) {
      observed.push(audio);
      return observed.length === 1 ? preview.promise : Promise.resolve('最后一个词。');
    },
    close() {},
  });
  for (let i = 0; i < 4; i++) session.ingest(i, speech);
  const tail = speech.subarray(0, 400);
  session.ingest(4, tail);
  session.ingest(4, tail);
  await assert.rejects(session.finish(6), /完整录音/);
  const result = session.finish(5);
  preview.resolve('最后');
  assert.deepEqual(await result, { text: '最后一个词。', pcm: Buffer.concat([speech, speech, speech, speech, tail]) });
  assert.deepEqual(observed[1].subarray(-tail.length), tail);
  session.close();
});
