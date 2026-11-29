export function voiceName(id: string) {
  if (id === 'vivian') return 'Vivian';
  if (id === 'ryan') return 'Ryan';
}

export {
  createReferenceTranscriptions, ReferenceConflict, ReferenceQueueFull, ReferenceTranscriptionRejected,
} from './application/reference-transcriptions.ts';
