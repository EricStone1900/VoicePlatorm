import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openLocalStorage } from '../dist/apps/api/src/modules/works/adapters/local-storage.js';
import { openJobs } from '../dist/apps/api/src/modules/jobs/adapters/sqlite-jobs.js';
import { openSynthesisStorage } from '../dist/apps/api/src/modules/synthesis/adapters/sqlite.js';
import { createSynthesis, SynthesisConflict } from '../dist/apps/api/src/modules/synthesis/public.js';

test('synthesis snapshots and distinct audio survive reopening while previews stay out of history', async (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'voice-synthesis-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const first = openLocalStorage(directory);
  openJobs(first);
  const initial = openSynthesisStorage(first);
  const synthesis = createSynthesis(initial, async (text, voice) => Buffer.from(text + ' ' + voice));
  const request = { id: 'one', transcriptId: 'same-transcript', text: '第一稿', voiceId: 'vivian', preview: false };
  const job = synthesis.submit(request);
  assert.deepEqual(synthesis.submit(request), job);
  assert.throws(() => synthesis.submit({ ...request, text: '另一稿' }), SynthesisConflict);
  await synthesis.run(job);
  await synthesis.run(synthesis.submit({ ...request, id: 'two', text: '第二稿', voiceId: 'ryan' }));
  await synthesis.run(synthesis.submit({ ...request, id: 'preview', preview: true }));
  const interrupted = synthesis.submit({ ...request, id: 'interrupted' });
  initial.put({ ...interrupted, state: 'running' });
  first.close();

  const second = openLocalStorage(directory);
  try {
    const storage = openSynthesisStorage(second);
    storage.recover();
    openJobs(second).recover();
    assert.deepEqual(storage.history().map(item => [item.text, item.voiceName]),
      [['第二稿', 'Ryan'], ['第一稿', 'Vivian']]);
    assert.equal(Buffer.from(storage.readAudio('one')).toString(), '第一稿 Vivian');
    assert.equal(Buffer.from(storage.readAudio('two')).toString(), '第二稿 Ryan');
    assert.equal(storage.readAudio('preview'), undefined);
    assert.equal(storage.find('interrupted').state, 'failed');
  } finally {
    second.close();
  }
});
