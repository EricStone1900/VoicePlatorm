export function createSerialQueue<Job>(
  next: () => Job | undefined,
  execute: (job: Job) => Promise<void>,
  reportError: (error: unknown) => void,
) {
  let active: Promise<void> | undefined;
  let stopping = false;
  let reserved = 0;
  let previousReservation = Promise.resolve();

  async function drain() {
    while (!stopping && !reserved) {
      const job = next();
      if (!job) return;
      await execute(job);
    }
  }

  function start() {
    if (!stopping && !reserved && !active) {
      active = Promise.resolve().then(drain).catch(reportError).finally(() => { active = undefined; });
    }
  }

  return {
    start,
    reserve() {
      reserved++;
      const ready = Promise.all([active, previousReservation]).then(() => {});
      let resolveDone!: () => void;
      const done = new Promise<void>(resolve => { resolveDone = resolve; });
      // Queue reservations as well as jobs so a new session waits for the old engine to exit.
      previousReservation = ready.then(() => done);
      let released = false;
      return {
        ready,
        async release() {
          if (released) return;
          released = true;
          await ready;
          reserved--;
          resolveDone();
          start();
        },
      };
    },
    async close() {
      stopping = true;
      await active;
    },
  };
}
