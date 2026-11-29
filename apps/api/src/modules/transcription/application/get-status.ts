export interface InferenceStatus {
  ping(): Promise<void>;
}

export async function getStatus(inference: InferenceStatus) {
  try {
    await inference.ping();
    return { worker: 'ready' } as const;
  } catch {
    return { worker: 'unavailable' } as const;
  }
}

