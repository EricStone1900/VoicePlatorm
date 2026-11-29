import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { readAsset, saveAsset, type AssetRepository, type MediaStore } from '../../works/public.ts';
import type { SynthesisJob, SynthesisRepository } from '../application/synthesis.ts';

interface Storage {
  db: DatabaseSync;
  index: AssetRepository;
  media: MediaStore;
}

type Row = (Omit<SynthesisJob, 'preview'> & { preview: number }) | undefined;
const unpack = (row: Row) => row && { ...row, preview: Boolean(row.preview) };

export function openSynthesisStorage({ db, index, media }: Storage) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS syntheses (
      id TEXT PRIMARY KEY,
      text TEXT NOT NULL,
      voiceId TEXT NOT NULL,
      voiceName TEXT NOT NULL,
      transcriptId TEXT,
      preview INTEGER NOT NULL,
      state TEXT NOT NULL CHECK(state IN ('waiting', 'running', 'completed', 'failed')),
      error TEXT,
      audioId TEXT REFERENCES assets(id)
    );
    PRAGMA user_version = 2;
  `);
  const select = 'SELECT id, text, voiceId, voiceName, transcriptId, preview, state, error FROM syntheses';
  const find = db.prepare(select + ' WHERE id = ?');
  const next = db.prepare(select + " WHERE state = 'waiting' ORDER BY rowid LIMIT 1");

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

  const repository: SynthesisRepository = {
    find: id => unpack(find.get(id) as Row),
    next: () => unpack(next.get() as Row),
    put(job) {
      db.prepare(`INSERT INTO syntheses (id, text, voiceId, voiceName, transcriptId, preview, state, error)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET state = excluded.state, error = excluded.error`)
        .run(job.id, job.text, job.voiceId, job.voiceName, job.transcriptId, Number(job.preview), job.state, job.error);
    },
    complete(job, audio) {
      transaction(() => {
        const audioId = randomUUID();
        saveAsset(index, media, { id: audioId, name: job.voiceName + '.wav', mime: 'audio/wav' }, audio);
        const saved = db.prepare("UPDATE syntheses SET state = 'completed', audioId = ? WHERE id = ? AND state = 'running'")
          .run(audioId, job.id);
        if (saved.changes !== 1) throw new Error('Synthesis job is no longer running');
      });
    },
    readAudio(id) {
      const row = db.prepare("SELECT audioId FROM syntheses WHERE id = ? AND state = 'completed'").get(id);
      return typeof row?.audioId === 'string' ? readAsset(index, media, row.audioId)?.content : undefined;
    },
  };

  function recover() {
    transaction(() => {
      const previews = db.prepare('SELECT audioId FROM syntheses WHERE preview = 1').all();
      db.exec('DELETE FROM syntheses WHERE preview = 1');
      const deleteAsset = db.prepare('DELETE FROM assets WHERE id = ?');
      for (const preview of previews) {
        if (typeof preview.audioId === 'string') deleteAsset.run(preview.audioId);
      }
      db.prepare("UPDATE syntheses SET state = 'failed', error = ? WHERE state = 'running'")
        .run('上次配音中断，请重试。');
    });
  }

  function history() {
    return db.prepare(select + " WHERE state = 'completed' AND preview = 0 ORDER BY rowid DESC")
      .all().map(row => unpack(row as Row)!);
  }

  return { ...repository, recover, history };
}
