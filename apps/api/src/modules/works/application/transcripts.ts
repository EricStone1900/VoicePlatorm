export interface TranscriptEdits {
  saveEdit(jobId: string, previous: string, text: string): 'saved' | 'missing' | 'conflict';
}
