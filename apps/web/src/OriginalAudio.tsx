import { useRef, useState } from 'react';
import { jobSchema, type TranscriptionJob } from '../../../packages/contracts/transcription.ts';

export function OriginalAudio({ job, onRemoved }: { job: TranscriptionJob; onRemoved(job: TranscriptionJob): void }) {
  const confirm = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  async function remove() {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/v1/transcriptions/' + job.id + '/audio', {
        method: 'DELETE', headers: { 'x-workbench-action': 'remove-original' },
      });
      if (!response.ok) throw new Error('Original removal failed');
      confirm.current?.close();
      onRemoved(jobSchema.parse(await response.json()));
    } catch {
      setMessage('暂时无法移除原声，请重试。');
    } finally {
      setBusy(false);
    }
  }

  if (job.originalRemoved) return <p role="status">工作台原声已移除。</p>;

  return <>
    <audio controls aria-label="录音原声" src={'/api/v1/transcriptions/' + job.id + '/audio'} />
    <div className="original-actions">
      <button type="button" onClick={() => { setMessage(''); confirm.current?.showModal(); }}>移除工作台原声</button>
    </div>
    <dialog ref={confirm} className="original-dialog" aria-labelledby="remove-original-title"
      aria-describedby="remove-original-detail" onCancel={event => { if (busy) event.preventDefault(); }}>
      <h3 id="remove-original-title">移除工作台原声？</h3>
      <p id="remove-original-detail">将移除「{job.name}」在工作台中的原声。文稿和已生成的配音仍可使用。</p>
      <div className="actions">
        <button type="button" autoFocus disabled={busy} onClick={() => confirm.current?.close()}>取消</button>
        <button type="button" className="danger-action" disabled={busy} onClick={() => void remove()}>
          {busy ? '正在移除…' : '移除原声'}
        </button>
      </div>
      <p role="status">{message}</p>
    </dialog>
  </>;
}
