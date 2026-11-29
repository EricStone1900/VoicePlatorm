import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import test from 'node:test';
import { buildApp } from '../dist/apps/api/src/bootstrap/app.js';
import { pythonInference } from '../dist/apps/api/src/modules/transcription/adapters/python.js';

test('API status with ready and unavailable inference adapters', async (t) => {
  for (const ready of [true, false]) {
    const app = buildApp({ async ping() { if (!ready) throw new Error('unavailable'); } });
    t.after(() => app.close());
    const response = await app.inject('/api/v1/status');
    assert.equal(response.statusCode, ready ? 200 : 503);
    assert.deepEqual(response.json(), { worker: ready ? 'ready' : 'unavailable' });
  }
});

test('private Python worker matches the versioned ping contract', async () => {
  const inference = pythonInference(process.env.WORKBENCH_PYTHON ?? 'python3', resolve('workers/inference/worker.py'));
  await inference.ping();
});

