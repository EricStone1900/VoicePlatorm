import { fsyncSync, closeSync, mkdirSync, openSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { TranscriptEdits } from '../application/transcripts.ts';
import type { Asset, AssetRepository, MediaStore } from '../application/assets.ts';

export function openLocalStorage(root: string) {
  const directory = join(root, 'media');
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(root, 'index.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
    CREATE TABLE IF NOT EXISTS assets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      mime TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS transcripts (
      jobId TEXT PRIMARY KEY REFERENCES jobs(id),
      text TEXT NOT NULL CHECK (length(trim(text)) > 0)
    );
  `);
  function mediaPath(id: string) {
    if (!/^[a-z0-9-]{1,80}$/i.test(id)) throw new Error('Invalid asset ID');
    return join(directory, id);
  }
  const index: AssetRepository = {
    add(asset) {
      db.prepare('INSERT INTO assets VALUES (?, ?, ?)').run(asset.id, asset.name, asset.mime);
    },
    find(id) {
      return db.prepare('SELECT id, name, mime FROM assets WHERE id = ?').get(id) as unknown as Asset | undefined;
    },
  };
  const media: MediaStore = {
    put(id, content) {
      const destination = mediaPath(id);
      const staging = destination + '.partial';
      const handle = openSync(staging, 'wx', 0o600);
      try {
        writeFileSync(handle, content);
        fsyncSync(handle);
      } finally {
        closeSync(handle);
      }
      renameSync(staging, destination);
    },
    get(id) {
      return readFileSync(mediaPath(id));
    },
  };
  const transcripts: TranscriptEdits = {
    saveEdit(jobId, previous, text) {
      const changed = db.prepare('UPDATE transcripts SET text = ? WHERE jobId = ? AND text = ?')
        .run(text, jobId, previous);
      if (changed.changes === 1) return 'saved';
      const current = db.prepare('SELECT text FROM transcripts WHERE jobId = ?').get(jobId);
      if (!current) return 'missing';
      return current.text === text ? 'saved' : 'conflict';
    },
  };
  return { db, directory, mediaPath, index, media, transcripts, close: () => db.close() };
}
