export function createSerialQueue<Job>(
  next: () => Job | undefined,
  execute: (job: Job) => Promise<void>,
  reportError: (error: unknown) => void,
) {
  let active: Promise<void> | undefined;
  let stopping = false;

  async function drain() {
    while (!stopping) {
      const job = next();
      if (!job) return;
      await execute(job);
    }
  }

  return {
    start() {
      if (!stopping && !active) {
        active = Promise.resolve().then(drain).catch(reportError).finally(() => { active = undefined; });
      }
    },
    async close() {
      stopping = true;
      await active;
    },
  };
}
