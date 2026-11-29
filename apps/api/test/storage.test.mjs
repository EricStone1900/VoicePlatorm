import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { openLocalStorage } from '../dist/apps/api/src/modules/works/adapters/local-storage.js';
import { readAsset, saveAsset } from '../dist/apps/api/src/modules/works/public.js';

test('the SQLite index and managed copy survive closing and reopening storage', (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'voice-storage-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const original = join(directory, 'source.wav');
  const root = join(directory, 'data');
  const content = Buffer.from([1, 2, 3, 4]);
  writeFileSync(original, content);
  const first = openLocalStorage(root);
  const asset = { id: 'asset-1', name: 'source.wav', mime: 'audio/wav' };
  saveAsset(first.index, first.media, asset, readFileSync(original));
  first.close();

  rmSync(original);
  const restarted = openLocalStorage(root);
  t.after(() => restarted.close());
  assert.deepEqual(readAsset(restarted.index, restarted.media, asset.id), { ...asset, content });
});

test('duplicate requests reuse their job and startup cleans interrupted writes', async (t) => {
  const { openJobs } = await import('../dist/apps/api/src/modules/jobs/adapters/sqlite-jobs.js');
  const { RequestConflict } = await import('../dist/apps/api/src/modules/jobs/public.js');
  const directory = mkdtempSync(join(tmpdir(), 'voice-recovery-'));
  const upload = { id: 'request-1', name: 'sample.wav', mime: 'audio/wav', content: Buffer.from('voice') };
  const first = openLocalStorage(directory);
  const jobs = openJobs(first);
  const job = jobs.submit(upload);
  assert.deepEqual(jobs.submit(upload), job);
  assert.throws(() => jobs.submit({ ...upload, content: Buffer.from('other') }), RequestConflict);
  first.db.prepare("UPDATE jobs SET state = 'running' WHERE id = ?").run(job.id);
  // A crash before SQLite commit leaves both the staged and the renamed files unindexed.
  writeFileSync(join(first.directory, 'partial-1.partial'), 'incomplete');
  first.media.put('uncommitted-1', Buffer.from('uncommitted'));
  first.close();

  const restarted = openLocalStorage(directory);
  t.after(() => {
    restarted.close();
    rmSync(directory, { recursive: true });
  });
  const recovered = openJobs(restarted);
  recovered.recover();
  assert.equal(recovered.find(job.id).state, 'failed');
  assert.equal(recovered.find(job.id).text, null);
  assert.equal(restarted.db.prepare('SELECT COUNT(*) AS count FROM assets').get().count, 1);
  for (const file of ['partial-1.partial', 'uncommitted-1']) {
    assert.throws(() => readFileSync(join(restarted.directory, file)), { code: 'ENOENT' });
  }
  assert.deepEqual(readAsset(restarted.index, restarted.media, job.assetId).content, upload.content);
});

test('restart reclaims a marked original and preserves independent media and transcript', async () => {
  const { openJobs } = await import('../dist/apps/api/src/modules/jobs/adapters/sqlite-jobs.js');
  const root = mkdtempSync(join(tmpdir(), 'voice-remove-'));
  try {
    const source = join(root, 'external.wav');
    const content = Buffer.from('external original');
    writeFileSync(source, content);
    const dataPath = join(root, 'data');
    const first = openLocalStorage(dataPath);
    const jobs = openJobs(first);
    const job = jobs.saveLive({ id: 'record', name: 'original.wav', mime: 'audio/wav', content }, '保留文稿');
    saveAsset(first.index, first.media, { id: 'independent-reference', name: 'reference.wav', mime: 'audio/wav' }, content);
    first.db.prepare('INSERT INTO removed_originals (jobId) VALUES (?)').run(job.id);
    assert.deepEqual(first.media.get(job.assetId), content);
    first.close();

    const second = openLocalStorage(dataPath);
    try {
      const reopened = openJobs(second);
      reopened.recover();
      assert.throws(() => second.media.get(job.assetId), { code: 'ENOENT' });
      assert.equal(reopened.find(job.id).text, '保留文稿');
      assert.equal(reopened.removeOriginal(job.id).originalRemoved, true);
      assert.deepEqual(readFileSync(source), content);
      assert.deepEqual(second.media.get('independent-reference'), content);
    } finally {
      second.close();
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
