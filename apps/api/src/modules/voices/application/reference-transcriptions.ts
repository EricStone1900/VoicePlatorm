export type ReferenceState = { id: string } & (
  | { state: 'waiting' | 'running' }
  | { state: 'completed'; text: string }
  | { state: 'failed'; error: string }
);

interface PendingReference {
  fingerprint: string;
  path?: string;
  expires: number;
  snapshot: ReferenceState;
}

export class ReferenceConflict extends Error {}
export class ReferenceQueueFull extends Error {}
export class ReferenceTranscriptionRejected extends Error {}

export function createReferenceTranscriptions(storage: {
  stage(id: string, content: Uint8Array): string;
  remove(path: string): void;
}, recognize: (path: string) => Promise<string>, now = Date.now) {
  const entries = new Map<string, PendingReference>();
  const ttl = 10 * 60_000;

  function removeMedia(job: PendingReference) {
    if (!job.path) return true;
    try {
      storage.remove(job.path);
      job.path = undefined;
      return true;
    } catch {
      // Keep the path until a later cleanup succeeds.
      return false;
    }
  }

  function prune() {
    for (const [id, job] of entries) {
      if (job.snapshot.state === 'running') continue;
      const expired = job.expires <= now();
      const terminal = job.snapshot.state === 'completed' || job.snapshot.state === 'failed';
      if ((expired || terminal) && removeMedia(job) && expired) entries.delete(id);
    }
  }

  return {
    prune,
    submit(id: string, fingerprint: string, content: Uint8Array) {
      prune();
      const old = entries.get(id);
      if (old) {
        if (old.fingerprint !== fingerprint) throw new ReferenceConflict();
        return old.snapshot;
      }
      if (entries.size >= 64 || [...entries.values()].filter(job => job.path).length >= 16) {
        throw new ReferenceQueueFull();
      }
      const snapshot = { id, state: 'waiting' } as const;
      const path = storage.stage(id, content);
      entries.set(id, { fingerprint, path, expires: now() + ttl, snapshot });
      return snapshot;
    },
    find(id: string) {
      prune();
      return entries.get(id)?.snapshot;
    },
    next() {
      prune();
      return [...entries.values()].find(job => job.snapshot.state === 'waiting' && job.expires > now())?.snapshot.id;
    },
    async run(id: string) {
      const job = entries.get(id);
      if (!job?.path || job.snapshot.state !== 'waiting') return;
      job.snapshot = { id, state: 'running' };
      try {
        job.snapshot = { id, state: 'completed', text: await recognize(job.path) };
      } catch (error) {
        job.snapshot = {
          id, state: 'failed', error: error instanceof ReferenceTranscriptionRejected
            ? error.message : '本地参考转写失败，请重试或手动填写逐字稿。',
        };
      } finally {
        job.expires = now() + ttl;
        removeMedia(job);
      }
    },
  };
}
