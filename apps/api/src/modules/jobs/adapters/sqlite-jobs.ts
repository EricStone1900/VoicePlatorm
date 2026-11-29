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
  `);
  const select = `SELECT jobs.id, assetId, assets.name, state, transcripts.text, error
    FROM jobs JOIN assets ON assets.id = jobs.assetId
    LEFT JOIN transcripts ON transcripts.jobId = jobs.id`;
  const lookup = db.prepare(select + ' WHERE jobs.id = ?');
  const find = (id: string) => lookup.get(id) as unknown as Job | undefined;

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
  }

  function submit(upload: Upload): Job {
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
      db.prepare("INSERT INTO jobs (id, assetId, fingerprint, state) VALUES (?, ?, ?, 'waiting')")
        .run(upload.id, assetId, fingerprint);
      return find(upload.id)!;
    });
  }

  return {
    submit, find, recover,
    next: () => db.prepare(select + " WHERE state = 'waiting' ORDER BY jobs.rowid LIMIT 1").get() as unknown as Job | undefined,
    retry(id: string) {
      return transaction(() => {
        db.prepare("UPDATE jobs SET state = 'waiting', error = NULL WHERE id = ? AND state = 'failed'").run(id);
        return find(id);
      });
    },
    list: () => db.prepare(select + ' ORDER BY jobs.rowid DESC').all() as unknown as Job[],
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
