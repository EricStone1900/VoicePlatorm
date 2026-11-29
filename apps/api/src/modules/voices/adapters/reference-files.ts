import { lstatSync, mkdirSync, readdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export function openReferenceFiles(directory: string) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  if (!lstatSync(directory).isDirectory()) throw new Error('Invalid reference staging directory');
  const filename = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\.audio$/i;
  function remove(path: string) {
    if (dirname(path) !== directory) throw new Error('Invalid reference path');
    try {
      unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.isFile() && filename.test(entry.name)) remove(join(directory, entry.name));
  }
  return {
    stage(id: string, content: Uint8Array) {
      const name = id + '.audio';
      if (!filename.test(name)) throw new Error('Invalid reference ID');
      const path = join(directory, name);
      writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
      return path;
    },
    remove,
  };
}
