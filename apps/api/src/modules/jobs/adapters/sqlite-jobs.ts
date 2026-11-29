import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import { saveAsset, type AssetRepository, type MediaStore } from '../../works/public.ts';
import { RequestConflict, type Job, type Upload } from '../application/submissions.ts';

interface Storage {
  db: DatabaseSync;
  directory: string;
  index: AssetRepository;
  media: MediaStore;
}

export function openJobs({ db, directory, index, media }: Storage) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS jobs (
      id TEXT PRIMARY KEY,
      assetId TEXT NOT NULL REFERENCES assets(id),
      fingerprint TEXT NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('waiting', 'running', 'completed', 'failed')),
      error TEXT
    );
    CREATE TABLE IF NOT EXISTS removed_originals (
      jobId TEXT PRIMARY KEY REFERENCES jobs(id),
      reclaimed INTEGER NOT NULL DEFAULT 0
    );
  `);
  const select = `SELECT jobs.id, assetId, assets.name, state, transcripts.text, error,
    removed_originals.jobId IS NOT NULL AS originalRemoved
    FROM jobs JOIN assets ON assets.id = jobs.assetId
    LEFT JOIN transcripts ON transcripts.jobId = jobs.id
    LEFT JOIN removed_originals ON removed_originals.jobId = jobs.id`;
  const lookup = db.prepare(select + ' WHERE jobs.id = ?');
  type Row = Omit<Job, 'originalRemoved'> & { originalRemoved: number };
  function jobFromRow(row: Row): Job {
    return { ...row, originalRemoved: Boolean(row.originalRemoved) };
  }
  const find = (id: string) => {
    const row = lookup.get(id) as unknown as Row | undefined;
    return row && jobFromRow(row);
  };

  function reclaimOriginal(jobId: string, assetId: string) {
    if (!/^[a-z0-9-]{1,80}$/i.test(assetId)) throw new Error('Invalid asset ID');
    try {
      unlinkSync(join(directory, assetId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
    db.prepare('UPDATE removed_originals SET reclaimed = 1 WHERE jobId = ?').run(jobId);
  }

  function transaction<T>(operation: () => T): T {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function recover() {
    transaction(() => {
      db.prepare("UPDATE jobs SET state = 'failed', error = ? WHERE state = 'running'")
        .run('上次转写中断，请重试。');
      for (const name of readdirSync(directory)) {
        if (/^[a-z0-9-]{1,80}\.partial$/i.test(name) ||
            (/^[a-z0-9-]{1,80}$/i.test(name) && !index.find(name))) {
          unlinkSync(join(directory, name));
        }
      }
    });
    const removals = db.prepare(`SELECT jobs.id, jobs.assetId FROM removed_originals
      JOIN jobs ON jobs.id = removed_originals.jobId WHERE reclaimed = 0`).all();
    for (const removal of removals) reclaimOriginal(String(removal.id), String(removal.assetId));
  }

  function insert(upload: Upload, text?: string): Job {
    const fingerprint = createHash('sha256')
      .update(JSON.stringify([upload.name, upload.mime])).update(upload.content).digest('hex');
    return transaction(() => {
      const previous = db.prepare('SELECT fingerprint FROM jobs WHERE id = ?').get(upload.id);
      if (previous) {
        if (previous.fingerprint !== fingerprint) throw new RequestConflict('请求已绑定到其他文件。');
        return find(upload.id)!;
      }
      const assetId = randomUUID();
      saveAsset(index, media, { id: assetId, name: upload.name, mime: upload.mime }, upload.content);
      db.prepare('INSERT INTO jobs (id, assetId, fingerprint, state) VALUES (?, ?, ?, ?)')
        .run(upload.id, assetId, fingerprint, text === undefined ? 'waiting' : 'completed');
      if (text !== undefined) db.prepare('INSERT INTO transcripts (jobId, text) VALUES (?, ?)').run(upload.id, text);
      return find(upload.id)!;
    });
  }

  return {
    submit: (upload: Upload) => insert(upload),
    saveLive: (upload: Upload, text: string) => insert(upload, text),
    find, recover,
    next: () => db.prepare(select + " WHERE state = 'waiting' ORDER BY jobs.rowid LIMIT 1").get() as unknown as Job | undefined,
    retry(id: string) {
      return transaction(() => {
        db.prepare("UPDATE jobs SET state = 'waiting', error = NULL WHERE id = ? AND state = 'failed'").run(id);
        return find(id);
      });
    },
    list: () => (db.prepare(select + ' ORDER BY jobs.rowid DESC').all() as unknown as Row[]).map(jobFromRow),
    removeOriginal(id: string) {
      const job = find(id);
      if (job?.state !== 'completed') return undefined;
      db.prepare('INSERT OR IGNORE INTO removed_originals (jobId) VALUES (?)').run(id);
      reclaimOriginal(id, job.assetId);
      return find(id);
    },
    claim(id: string) {
      return db.prepare("UPDATE jobs SET state = 'running' WHERE id = ? AND state = 'waiting'").run(id).changes === 1;
    },
    complete(id: string, text: string) {
      transaction(() => {
        const result = db.prepare("UPDATE jobs SET state = 'completed' WHERE id = ? AND state = 'running'").run(id);
        if (result.changes !== 1) throw new Error('Job is no longer running');
        db.prepare('INSERT INTO transcripts (jobId, text) VALUES (?, ?)').run(id, text);
      });
    },
    fail(id: string, error: string) {
      db.prepare("UPDATE jobs SET state = 'failed', error = ? WHERE id = ? AND state = 'running'").run(error, id);
    },
  };
}
