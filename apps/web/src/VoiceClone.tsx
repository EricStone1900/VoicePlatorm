import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  cloneNameSchema, maxReferenceBytes, namedVoiceSchema, referenceTextSchema, synthesisJobSchema,
  type SynthesisJob,
} from '../../../packages/contracts/synthesis.ts';
import { audioType } from '../../../packages/contracts/transcription.ts';

type NamedVoice = ReturnType<typeof namedVoiceSchema.parse>;
const voiceApi = '/api/v1/voices';

export function VoiceClone({ onSaved }: { onSaved(voice: NamedVoice): void }) {
  const [file, setFile] = useState<File>();
  const [reference, setReference] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [name, setName] = useState('');
  const [job, setJob] = useState<SynthesisJob>();
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const pendingId = useRef<string | undefined>(undefined);
  const activeId = (job?.state === 'waiting' || job?.state === 'running') ? job.id : undefined;

  useEffect(() => {
    if (!activeId) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch('/api/v1/syntheses/' + activeId, { signal: controller.signal });
        if (response.status === 404) {
          if (!controller.signal.aborted) {
            setJob(undefined);
            setMessage('试听已过期，请重新生成。');
          }
          return;
        }
        if (!response.ok) throw new Error('Preview unavailable');
        const state = synthesisJobSchema.parse(await response.json());
        if (!controller.signal.aborted) {
          setJob(state);
          setMessage(state.error ?? '');
        }
      } catch {
        if (!controller.signal.aborted) setMessage('暂时无法读取试听状态，正在重连。');
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(poll, 600);
      }
    }
    void poll();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [activeId]);

  function invalidate() {
    pendingId.current = undefined;
    setJob(undefined);
    setSaved(false);
    setMessage('');
  }

  async function preview(event: FormEvent) {
    event.preventDefault();
    if (busy || activeId) return;
    if (!file || !audioType(file.name) || !file.size || file.size > maxReferenceBytes ||
      !referenceTextSchema.safeParse(reference).success || !authorized) {
      setMessage('请选择不超过 8 MB、30 秒的参考音频，填写对应文字并确认使用授权。');
      return;
    }
    setBusy(true);
    setSaved(false);
    setMessage('');
    pendingId.current ??= crypto.randomUUID();
    try {
      const response = await fetch(voiceApi + '/preview', {
        method: 'POST',
        headers: {
          'content-type': 'application/octet-stream',
          'x-request-id': pendingId.current,
          'x-audio-name': encodeURIComponent(file.name),
          'x-reference-text': encodeURIComponent(reference),
          'x-voice-authorized': 'yes',
        },
        body: file,
      });
      if (!response.ok) throw new Error('Preview submission failed');
      const result = synthesisJobSchema.parse(await response.json());
      pendingId.current = undefined;
      setJob(result);
    } catch {
      setMessage('试听提交失败，参考音频和文字已保留。');
    } finally {
      setBusy(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || job?.state !== 'completed' || saved) return;
    const valid = cloneNameSchema.safeParse(name);
    if (!valid.success) {
      setMessage('请输入 1 至 60 字的音色名称。');
      document.getElementById('clone-name')?.focus();
      return;
    }
    setBusy(true);
    try {
      const response = await fetch(voiceApi + '/' + job.voiceId + '/name', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: valid.data }),
      });
      if (!response.ok) throw new Error('Name failed');
      onSaved(namedVoiceSchema.parse(await response.json()));
      setSaved(true);
      setMessage('音色已保存，可在配音区选择。');
    } catch {
      setMessage('保存失败，试听结果仍可播放，请重试。');
    } finally {
      setBusy(false);
    }
  }

  return <details className="voice-clone">
    <summary>创建克隆音色</summary>
    <form noValidate onSubmit={event => void preview(event)}>
      <label htmlFor="clone-file">参考录音</label>
      <input id="clone-file" type="file" accept=".wav,.mp3,.flac" disabled={busy || Boolean(activeId)}
        onChange={event => { setFile(event.target.files?.[0]); invalidate(); }} />
      <label htmlFor="clone-reference">参考录音的逐字稿</label>
      <textarea id="clone-reference" className="resize-none" rows={3} value={reference} maxLength={1000}
        readOnly={busy || Boolean(activeId)} onChange={event => { setReference(event.target.value); invalidate(); }} />
      <label><input id="clone-authorized" type="checkbox" checked={authorized} disabled={busy || Boolean(activeId)}
        onChange={event => { setAuthorized(event.target.checked); invalidate(); }} /> 我有权使用这段录音创建音色</label>
      <button type="submit" disabled={busy || Boolean(activeId)}>生成克隆试听</button>
    </form>
    {job?.state === 'completed' && <form noValidate onSubmit={event => void save(event)}>
      <audio controls aria-label="克隆音色试听" src={'/api/v1/syntheses/' + job.id + '/audio'} />
      {!saved && <>
        <label htmlFor="clone-name">音色名称</label>
        <input id="clone-name" value={name} maxLength={60} onChange={event => setName(event.target.value)} />
        <button type="submit" disabled={busy}>保存音色</button>
      </>}
    </form>}
    <p role="status">{message || (job?.state === 'waiting' ? '试听等待处理。'
      : job?.state === 'running' ? '正在生成试听…' : '')}</p>
  </details>;
}
