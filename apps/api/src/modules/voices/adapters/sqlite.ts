import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { saveAsset, type AssetRepository, type MediaStore } from '../../works/public.ts';

interface Voice {
  id: string;
  name: string | null;
  assetId: string;
  referenceText: string;
}

export function openVoiceLibrary({ db, index, media }: {
  db: DatabaseSync;
  index: AssetRepository;
  media: MediaStore;
}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cloned_voices (
      id TEXT PRIMARY KEY,
      name TEXT,
      assetId TEXT NOT NULL REFERENCES assets(id),
      referenceText TEXT NOT NULL
    );
    PRAGMA user_version = 3;
  `);
  return {
    find(id: string) {
      return db.prepare('SELECT * FROM cloned_voices WHERE id = ?').get(id) as unknown as Voice | undefined;
    },
    matchesRecording(assetId: string, audio: Buffer) {
      return audio.equals(media.get(assetId));
    },
    list() {
      return db.prepare('SELECT id, name FROM cloned_voices WHERE name IS NOT NULL ORDER BY rowid DESC').all();
    },
    create(id: string, filename: string, mime: string, audio: Buffer, referenceText: string) {
      const assetId = randomUUID();
      db.exec('BEGIN IMMEDIATE');
      try {
        saveAsset(index, media, { id: assetId, name: filename, mime }, audio);
        db.prepare('INSERT INTO cloned_voices VALUES (?, NULL, ?, ?)').run(id, assetId, referenceText);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    save(id: string, name: string) {
      db.prepare('UPDATE cloned_voices SET name = ? WHERE id = ? AND name IS NULL').run(name, id);
      return db.prepare('SELECT id, name FROM cloned_voices WHERE id = ? AND name IS NOT NULL').get(id);
    },
    recover() {
      db.exec(`BEGIN IMMEDIATE;
        CREATE TEMP TABLE IF NOT EXISTS stale_voice_assets (id TEXT PRIMARY KEY);
        INSERT INTO stale_voice_assets SELECT assetId FROM cloned_voices WHERE name IS NULL;
        DELETE FROM cloned_voices WHERE name IS NULL;
        DELETE FROM assets WHERE id IN (SELECT id FROM stale_voice_assets);
        DROP TABLE stale_voice_assets;
        COMMIT;`);
    },
  };
}
