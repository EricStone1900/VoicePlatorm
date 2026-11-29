import { useEffect, useRef, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { VoiceClone } from './VoiceClone.tsx';
import { SynthesisHistory } from './SynthesisHistory.tsx';
import { maxSynthesisText, namedVoiceSchema, presetVoices, synthesisJobSchema, type SynthesisJob, type VoiceId } from '../../../packages/contracts/synthesis.ts';

export interface SynthesisSource {
  id: string;
  text: string;
}

const api = '/api/v1/syntheses';
const labels = { waiting: '等待处理', running: '正在生成音频…', completed: '音频已就绪。', failed: '配音失败。' };

export function Synthesis({ source }: { source?: SynthesisSource }) {
  const [text, setText] = useState('');
  const [named, setNamed] = useState<ReturnType<typeof namedVoiceSchema.parse>[]>([]);
  const [voiceId, setVoiceId] = useState<VoiceId>('vivian');
  const [job, setJob] = useState<SynthesisJob>();
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState('');
  const [pollError, setPollError] = useState(false);
  const pendingRequest = useRef<{ key: string; id: string } | undefined>(undefined);
  const field = useRef<HTMLTextAreaElement>(null);
  const active = job?.state === 'waiting' || job?.state === 'running';
  const activeId = active ? job.id : undefined;

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/v1/voices', { signal: controller.signal }).then(async response => {
      if (!response.ok) return;
      const voices = z.array(namedVoiceSchema).parse(await response.json());
      if (!controller.signal.aborted) setNamed(voices);
    }).catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!source) return;
    setText(source.text);
    setMessage('');
    field.current?.focus();
  }, [source]);

  useEffect(() => {
    if (!activeId) return;
    const signal = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const response = await fetch(api + '/' + activeId, { signal: signal.signal });
        if (!response.ok) throw new Error('Unavailable');
        const result = synthesisJobSchema.parse(await response.json());
        if (signal.signal.aborted) return;
        setJob(result);
        setPollError(false);
      } catch {
        if (!signal.signal.aborted) setPollError(true);
      } finally {
        if (!signal.signal.aborted) timer = setTimeout(poll, 600);
      }
    }
    void poll();
    return () => { clearTimeout(timer); signal.abort(); };
  }, [activeId]);

  async function submit(preview: boolean) {
    if (sending || active) return;
    const content = preview ? '试听' : text.trim();
    if (!content || content.length > maxSynthesisText) {
      setMessage('请输入 1 至 1000 字的配音文字。');
      field.current?.focus();
      return;
    }
    const request = { text: content, voiceId, transcriptId: preview ? null : source?.id ?? null, preview };
    const key = JSON.stringify(request);
    if (pendingRequest.current?.key !== key) pendingRequest.current = { key, id: crypto.randomUUID() };
    setSending(true);
    setMessage('');
    try {
      const response = await fetch(api, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...request, id: pendingRequest.current.id }),
      });
      if (!response.ok) throw new Error('Submit failed');
      setJob(synthesisJobSchema.parse(await response.json()));
      pendingRequest.current = undefined;
    } catch {
      setMessage('提交失败，文字和音色已保留，请重试。');
    } finally {
      setSending(false);
    }
  }

  async function retry() {
    if (!job || sending || active) return;
    setSending(true);
    setMessage('');
    try {
      const response = await fetch(api + '/' + job.id + '/retry', {
        method: 'POST', headers: { 'x-workbench-action': 'retry' },
      });
      if (!response.ok) throw new Error('Retry failed');
      setJob(synthesisJobSchema.parse(await response.json()));
    } catch {
      setMessage('未能提交重试，请检查本地服务。');
    } finally {
      setSending(false);
    }
  }

  function generate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit(false);
  }

  return <section className="panel synthesis" aria-labelledby="synthesis-title">
    <h2 id="synthesis-title" tabIndex={-1}>配音</h2>
    <form noValidate onSubmit={generate}>
      <label htmlFor="synthesis-text">配音文字</label>
      <textarea id="synthesis-text" ref={field} className="resize-none" rows={5} value={text}
        aria-describedby="synthesis-message" onChange={event => { setText(event.target.value); setMessage(''); }} />
      <fieldset>
        <legend>配音音色</legend>
        {[...presetVoices, ...named].map(voice => <label key={voice.id}>
          <input type="radio" name="voice" value={voice.id} checked={voiceId === voice.id}
            onChange={() => setVoiceId(voice.id)} /> {voice.name}
        </label>)}
      </fieldset>
      <div className="actions">
        <button type="submit" disabled={sending || active}>生成配音</button>
        <button type="button" disabled={sending || active} onClick={() => void submit(true)}>试听所选音色</button>
      </div>
      <p id="synthesis-message" role="status">{message || (sending ? '正在提交…' : '')}</p>
    </form>
    {job && <div className="synthesis-result">
      <p role="status">{job.voiceName} · {job.preview ? '试听' : '配音'} · {pollError ? '连接中断，正在重连…' : job.error ?? labels[job.state]}</p>
      {job.state === 'failed' && <button type="button" disabled={sending} onClick={() => void retry()}>重试此任务</button>}
      {job.state === 'completed' && <audio controls aria-label={job.preview ? '音色试听' : '生成的配音'}
        src={api + '/' + job.id + '/audio'} />}
    </div>}
    <VoiceClone onSaved={voice => {
      setNamed(voices => [voice, ...voices.filter(item => item.id !== voice.id)]);
      setVoiceId(voice.id);
    }} />
    <SynthesisHistory completed={job?.state === 'completed' && !job.preview ? job.id : undefined} />
  </section>;
}
