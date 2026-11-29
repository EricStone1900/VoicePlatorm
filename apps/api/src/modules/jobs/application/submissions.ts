export type JobState = 'waiting' | 'running' | 'completed' | 'failed';

export interface Job {
  id: string;
  assetId: string;
  name: string;
  state: JobState;
  text: string | null;
  error: string | null;
  originalRemoved?: boolean;
}

export interface Upload {
  id: string;
  name: string;
  mime: string;
  content: Uint8Array;
}

export interface JobSubmissions {
  submit(upload: Upload): Job;
  find(id: string): Job | undefined;
  list(): Job[];
  removeOriginal(id: string): Job | undefined;
  retry(id: string): Job | undefined;
  claim(id: string): boolean;
  complete(id: string, text: string): void;
  fail(id: string, error: string): void;
}

export class RequestConflict extends Error {}
