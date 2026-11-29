import { useState, type FormEvent } from 'react';
import { jobSchema, transcriptEditSchema, type TranscriptionJob } from '../../../packages/contracts/transcription.ts';

export interface Draft {
  text: string;
  previous: string;
}

export function TranscriptEditor({ job, draft, onDraft, onSaved }: {
  job: TranscriptionJob;
  draft?: Draft;
  onDraft(value: Draft | undefined): void;
  onSaved(job: TranscriptionJob): void;
}) {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [conflict, setConflict] = useState(false);
  const saved = job.text ?? '';
  const text = draft?.text ?? saved;

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !draft) return;
    const edit = transcriptEditSchema.safeParse(draft);
    if (!edit.success) {
      setMessage('请输入 1 至 100000 字的文稿。');
      document.getElementById('transcript-copy')?.focus();
      return;
    }
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/v1/transcriptions/' + job.id + '/text', {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(edit.data),
      });
      if (response.status === 409) {
        setConflict(true);
        setMessage('保存版已更新。请核对下方文字后再保存。');
        return;
      }
      if (!response.ok) throw new Error('Save failed');
      onSaved(jobSchema.parse(await response.json()));
      setConflict(false);
      setMessage('文稿已保存。');
    } catch {
      setMessage('保存失败，修改已保留，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <form className="transcript-editor" noValidate onSubmit={event => void save(event)}>
    <label htmlFor="transcript-copy">转写文稿</label>
    <textarea id="transcript-copy" className="copy resize-none" rows={7} maxLength={100000}
      value={text} readOnly={busy} aria-describedby="save-message"
      onChange={event => {
        const value = event.target.value;
        setMessage('');
        onDraft(value === saved ? undefined : { text: value, previous: draft?.previous ?? saved });
      }} />
    {conflict && <details open>
      <summary>当前保存版</summary>
      <p className="saved-copy">{saved}</p>
      <button type="button" disabled={saved === draft?.previous} onClick={() => {
        onDraft({ text, previous: saved });
        setConflict(false);
        setMessage('请确认修改后再次保存。');
      }}>以当前保存版为基准</button>
    </details>}
    <button type="submit" disabled={busy || !draft || conflict}>{busy ? '正在保存…' : '保存文稿'}</button>
    <p id="save-message" role="status">{message || (draft ? '有未保存的修改。' : '')}</p>
  </form>;
}
