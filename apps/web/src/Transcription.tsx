import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Synthesis, type SynthesisSource } from './Synthesis.tsx';
import { TranscriptEditor, type Draft } from './TranscriptEditor.tsx';
import { OriginalAudio } from './OriginalAudio.tsx';
import { Recording } from './Recording.tsx';
import { LiveRecording } from './LiveRecording.tsx';
import { z } from 'zod';
import { audioType, jobSchema, maxAudioBytes, type TranscriptionJob } from '../../../packages/contracts/transcription.ts';

const api = '/api/v1/transcriptions';
const stateNames = { waiting: '等待处理', running: '正在转写', completed: '已完成', failed: '转写失败' };

export function Transcription() {
  const [captureBusy, setCaptureBusy] = useState(false);
  const [mode, setMode] = useState<'batch' | 'live'>('batch');
  const [jobs, setJobs] = useState<TranscriptionJob[]>([]);
  const [source, setSource] = useState<SynthesisSource>();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string>();
  const [file, setFile] = useState<File>();
  const [submitting, setSubmitting] = useState(false);
  const [retrying, setRetrying] = useState<string>();
  const [retryError, setRetryError] = useState<string>();
  const [message, setMessage] = useState('');
  const [historyLoaded, setHistoryLoaded] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [refreshError, setRefreshError] = useState(false);
  const [revision, refresh] = useState(0);
  const request = useRef<{ file: File; id: string } | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const workArea = useRef<HTMLDivElement>(null);
  const current = jobs.find(job => job.id === selected);

  function setDraft(id: string, draft?: Draft) {
    setDrafts(previous => {
      const next = { ...previous };
      if (draft) next[id] = draft;
      else delete next[id];
      return next;
    });
  }

  const dirty = Object.keys(drafts).length > 0;
  useEffect(() => {
    if (!dirty) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const response = await fetch(api, { signal: controller.signal });
        if (!response.ok) throw new Error('History unavailable');
        const result = z.array(jobSchema).parse(await response.json());
        if (!controller.signal.aborted) {
          setJobs(result);
          setHistoryLoaded(true);
          setRefreshError(false);
        }
      } catch {
        if (!controller.signal.aborted) setRefreshError(true);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(load, 750);
      }
    }
    void load();
    return () => { clearTimeout(timer); controller.abort(); };
  }, [revision]);

  function submit(event: FormEvent) {
    event.preventDefault();
    void submitAudio(file);
  }

  async function submitAudio(candidate?: File) {
    if (submitting) return;
    if (!candidate || !audioType(candidate.name) || !candidate.size || candidate.size > maxAudioBytes) {
      setMessage('请选择不超过 32 MB 的有效 WAV、MP3 或 FLAC 文件。');
      input.current?.focus();
      return;
    }
    setMessage('');
    setSubmitting(true);
    if (request.current?.file !== candidate) request.current = { file: candidate, id: crypto.randomUUID() };
    try {
      const response = await fetch(api, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream', 'x-request-id': request.current.id,
          'x-audio-name': encodeURIComponent(candidate.name) },
        body: candidate,
      });
      if (!response.ok) throw new Error('Upload failed');
      const job = jobSchema.parse(await response.json());
      request.current = undefined;
      setSelected(job.id);
      setJobs(list => list.some(item => item.id === job.id) ? list : [job, ...list]);
      refresh(value => value + 1);
    } catch {
      setMessage('文件提交失败，请重试。');
    } finally {
      setSubmitting(false);
    }
  }

  async function retry(id: string) {
    if (retrying) return;
    setRetrying(id);
    setRetryError(undefined);
    try {
      const response = await fetch(api + '/' + id + '/retry', {
        method: 'POST',
        headers: { 'x-workbench-action': 'retry' },
      });
      if (!response.ok) throw new Error('Retry failed');
      const job = jobSchema.parse(await response.json());
      setJobs(list => list.map(item => item.id === id ? job : item));
      refresh(value => value + 1);
    } catch {
      setRetryError(id);
    } finally {
      setRetrying(undefined);
    }
  }

  return <div className="workspace">
    <aside className="panel history" aria-label="转写记录">
      <h2 className="history-title">转写记录</h2>
      <button className="history-toggle" type="button" aria-expanded={historyOpen}
        aria-controls="history-content" onClick={() => setHistoryOpen(open => !open)}>
        <span>转写记录</span><span aria-hidden="true">{historyOpen ? '−' : '+'}</span>
      </button>
      <div id="history-content" className="history-content" data-open={historyOpen}>
        {refreshError && <p role="status">暂时无法读取记录，正在重连。</p>}
        {!refreshError && !historyLoaded && <p role="status">正在读取记录…</p>}
        {!refreshError && historyLoaded && !jobs.length && <p>录音或导入音频后，转写记录会显示在这里。</p>}
        <ul className="jobs">{jobs.map(job => <li key={job.id}>
          <button type="button" aria-pressed={selected === job.id} onClick={() => {
            setSelected(job.id);
            if (historyOpen) {
              setHistoryOpen(false);
              workArea.current?.focus();
            }
          }}>
            <span>{job.name}</span><span>{stateNames[job.state]}</span>
          </button>
        </li>)}</ul>
      </div>
    </aside>
    <div className="work-area" ref={workArea} tabIndex={-1}>
      <section className="panel" aria-labelledby="transcription-title">
        <h2 id="transcription-title" tabIndex={-1}>转写</h2>
        <div className="capture-options">
          <div>
            <fieldset className="recording-mode" disabled={captureBusy}>
              <legend>转写模式</legend>
              <label><input type="radio" name="transcription-mode" checked={mode === 'batch'} onChange={() => setMode('batch')} /> 录完再转</label>
              <label><input type="radio" name="transcription-mode" checked={mode === 'live'} onChange={() => setMode('live')} /> 实时转写</label>
            </fieldset>
            {mode === 'batch'
              ? <Recording disabled={submitting} onBusy={setCaptureBusy} onSelect={file => void submitAudio(file)} />
              : <LiveRecording disabled={submitting} onBusy={setCaptureBusy} onSaved={id => {
                setSelected(id);
                refresh(value => value + 1);
              }} />}
          </div>
          <div className="import-audio">
            <h3><label htmlFor="audio-file">导入音频</label></h3>
            <form noValidate onSubmit={submit}>
              <input id="audio-file" ref={input} type="file" accept=".wav,.mp3,.flac"
                disabled={submitting} aria-describedby="file-message" onChange={event => {
                  setFile(event.target.files?.[0]);
                  request.current = undefined;
                  setMessage('');
                }} />
              <button type="submit" disabled={submitting}>{submitting ? '正在提交…' : '开始转写'}</button>
              <p id="file-message" role="status">{message}</p>
            </form>
          </div>
        </div>
      </section>
      {current && <section className="panel transcript" aria-labelledby="transcript-title">
        <h2 id="transcript-title">{current.name}</h2>
        <p role="status">{current.error ?? stateNames[current.state]}</p>
        {current.state === 'failed' && <>
          <button type="button" onClick={() => input.current?.click()}>重新选择文件</button>
          <button type="button" disabled={Boolean(retrying)} onClick={() => void retry(current.id)}>
            {retrying === current.id ? '正在提交…' : '重新转写'}
          </button>
          {retryError === current.id && <p role="status">未能提交重试，请检查本地服务。</p>}
        </>}
        {current.state === 'completed'  && <>
          <OriginalAudio key={current.id} job={current} onRemoved={job => {
            setJobs(list => list.map(item => item.id === job.id ? job : item));
            refresh(value => value + 1);
          }} />
          <TranscriptEditor key={current.id} job={current} draft={drafts[current.id]}
            onDraft={draft => setDraft(current.id, draft)}
            onSaved={job => {
              setDraft(job.id);
              setJobs(list => list.map(item => item.id === job.id ? job : item));
              refresh(value => value + 1);
            }} />
          <button className="to-synthesis" type="button" onClick={() => setSource({
            id: current.id, text: drafts[current.id]?.text ?? current.text ?? '',
          })}>用此文稿配音</button>
        </>}
      </section>}
      <Synthesis source={source} />
    </div>
  </div>;
}
