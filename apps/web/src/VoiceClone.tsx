import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  cloneNameSchema, clonePreviewExample, maxReferenceBytes, namedVoiceSchema, referenceTextSchema, synthesisJobSchema,
  type SynthesisJob,
} from '../../../packages/contracts/synthesis.ts';
import { referenceJobSchema } from '../../../packages/contracts/reference-transcription.ts';
import { audioType } from '../../../packages/contracts/transcription.ts';

type NamedVoice = ReturnType<typeof namedVoiceSchema.parse>;
const voiceApi = '/api/v1/voices';
const referenceApi = voiceApi + '/reference-transcriptions';

export function VoiceClone({ onSaved }: { onSaved(voice: NamedVoice): void }) {
  const [file, setFile] = useState<File>();
  const [reference, setReference] = useState('');
  const [authorized, setAuthorized] = useState(false);
  const [useExample, setUseExample] = useState(false);
  const [manual, setManual] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [recognizing, setRecognizing] = useState(false);
  const [recognitionMessage, setRecognitionMessage] = useState('');
  const recognition = useRef<AbortController | undefined>(undefined);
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

  useEffect(() => {
    if (!file || !authorized || manual) return;
    if (!audioType(file.name) || !file.size || file.size > maxReferenceBytes) {
      setRecognitionMessage('请选择不超过 8 MB 的 WAV、MP3 或 FLAC 参考录音。');
      return;
    }
    const controller = new AbortController();
    recognition.current = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const id = crypto.randomUUID();
    const active = () => recognition.current === controller && !controller.signal.aborted;

    async function read(response: Response) {
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        throw new Error(response.status === 413 ? '参考录音不能超过 8 MB。'
          : response.status === 404 ? '参考转写已过期，请重试或手动填写。'
          : typeof body?.error === 'string' ? body.error : '无法启动参考转写，请重试或手动填写。');
      }
      return referenceJobSchema.parse(body);
    }

    function fail(error: unknown) {
      if (!active()) return;
      setRecognizing(false);
      setRecognitionMessage(error instanceof TypeError ? '无法连接本机服务，请重试或手动填写。'
        : error instanceof Error ? error.message : '参考转写失败，请重试或手动填写。');
    }

    async function update(response: Response) {
      const job = await read(response);
      if (!active()) return;
      if (job.state === 'completed') {
        setReference(job.text);
        setRecognizing(false);
        setRecognitionMessage('逐字稿已生成，可校对后试听。');
      } else if (job.state === 'failed') {
        fail(new Error(job.error));
      } else {
        setRecognitionMessage(job.state === 'waiting' ? '参考转写等待处理…' : '正在识别参考录音…');
        timer = setTimeout(() => {
          void fetch(referenceApi + '/' + id, { signal: controller.signal }).then(update).catch(fail);
        }, 500);
      }
    }

    setRecognizing(true);
    setRecognitionMessage('正在提交参考录音…');
    void fetch(referenceApi, {
      method: 'POST', signal: controller.signal, body: file,
      headers: {
        'content-type': 'application/octet-stream', 'x-request-id': id,
        'x-audio-name': encodeURIComponent(file.name), 'x-voice-authorized': 'yes',
      },
    }).then(update).catch(fail);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [file, authorized, manual, attempt]);

  function cancelRecognition() {
    recognition.current?.abort();
    recognition.current = undefined;
    setRecognizing(false);
    setRecognitionMessage('');
  }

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
    cancelRecognition();
    setManual(true);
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
          'x-preview-source': useExample ? 'example' : 'reference',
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
        onChange={event => {
          cancelRecognition();
          setFile(event.target.files?.[0]);
          setAuthorized(false);
          setReference('');
          setManual(false);
          invalidate();
        }} />
      <label htmlFor="clone-reference">参考录音的逐字稿</label>
      <textarea id="clone-reference" className="resize-none" rows={3} value={reference} maxLength={1000}
        aria-describedby="clone-recognition-status"
        readOnly={busy || Boolean(activeId)} onChange={event => {
          cancelRecognition();
          setManual(true);
          setReference(event.target.value);
          invalidate();
        }} />
      <p id="clone-recognition-status" role="status">{recognitionMessage}</p>
      <div className="actions">
        <button type="button" disabled={busy || Boolean(activeId)} onClick={() => {
          cancelRecognition();
          setManual(true);
          document.getElementById('clone-reference')?.focus();
        }}>手动填写逐字稿</button>
        {file && authorized && !recognizing && (recognitionMessage || manual) && <button type="button"
          disabled={busy || Boolean(activeId)} onClick={() => {
            invalidate();
            setManual(false);
            setAttempt(value => value + 1);
          }}>重新识别逐字稿</button>}
      </div>
      <label><input id="clone-authorized" type="checkbox" checked={authorized} disabled={busy || Boolean(activeId)}
        onChange={event => {
          if (!event.target.checked) cancelRecognition();
          setAuthorized(event.target.checked);
          invalidate();
        }} /> 我有权使用这段录音创建音色</label>
      <label><input id="clone-preview-example" type="checkbox" checked={useExample} disabled={busy || Boolean(activeId)}
        aria-describedby="clone-preview-source"
        onChange={event => {
          setUseExample(event.target.checked);
          invalidate();
        }} /> 使用示例句试听</label>
      <p id="clone-preview-source">{useExample ? clonePreviewExample : '试听将朗读上方的逐字稿。'}</p>
      <button type="submit" disabled={busy || Boolean(activeId)}>生成克隆试听</button>
    </form>
    {job?.state === 'completed' && <form noValidate onSubmit={event => void save(event)}>
      <p className="copy">试听文稿：{job.text}</p>
      <audio controls aria-label="克隆音色试听" src={'/api/v1/syntheses/' + job.id + '/audio'} />
      {!saved && <>
        <label htmlFor="clone-name">音色名称</label>
        <input id="clone-name" value={name} maxLength={60} onChange={event => setName(event.target.value)} />
        <button type="submit" disabled={busy}>保存音色</button>
      </>}
    </form>}
    <p id="clone-preview-status" role="status">{message || (job?.state === 'waiting' ? '试听等待处理。'
      : job?.state === 'running' ? '正在生成试听…' : '')}</p>
  </details>;
}
