import { useEffect, useRef, useState } from 'react';

const rate = 16_000;

async function toWave(chunks: Blob[]) {
  const context = new OfflineAudioContext(1, 1, rate);
  const decoded = await context.decodeAudioData(await new Blob(chunks).arrayBuffer());
  const mono = new OfflineAudioContext(1, decoded.length, rate);
  const source = mono.createBufferSource();
  source.buffer = decoded;
  source.connect(mono.destination);
  source.start();
  const samples = (await mono.startRendering()).getChannelData(0);
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);
  for (const [offset, text] of [[0, 'RIFF'], [8, 'WAVEfmt '], [36, 'data']] as const) {
    for (let index = 0; index < text.length; index++) view.setUint8(offset + index, text.charCodeAt(index));
  }
  view.setUint32(4, buffer.byteLength - 8, true);
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  view.setUint32(40, samples.length * 2, true);
  for (let index = 0; index < samples.length; index++) {
    view.setInt16(44 + index * 2, Math.round(Math.max(-1, Math.min(1, samples[index])) * 32767), true);
  }
  return new File([buffer], '录音-' + new Date().toISOString().replaceAll(':', '-') + '.wav', { type: 'audio/wav' });
}

export function Recording({ onSelect, disabled, onBusy }: { onSelect(file: File): void; disabled: boolean; onBusy(busy: boolean): void }) {
  const [state, setState] = useState<'idle' | 'permission' | 'recording' | 'processing'>('idle');
  const [recording, setRecording] = useState<File>();
  const [preview, setPreview] = useState('');
  const [message, setMessage] = useState('');
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const mounted = useRef(true);
  const timeout = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  function release() {
    clearTimeout(timeout.current);
    stream.current?.getTracks().forEach(track => track.stop());
    stream.current = null;
  }

  useEffect(() => { onBusy(state !== 'idle'); }, [state, onBusy]);

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; release(); };
  }, []);

  useEffect(() => {
    if (!recording) { setPreview(''); return; }
    const url = URL.createObjectURL(recording);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [recording]);

  function stop() {
    if (recorder.current?.state !== 'recording') return;
    setState('processing');
    recorder.current.stop();
  }

  async function start() {
    if (state !== 'idle') return;
    setState('permission');
    setMessage('');
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        throw new Error('Recording unavailable');
      }
      const input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mounted.current) {
        input.getTracks().forEach(track => track.stop());
        return;
      }
      stream.current = input;
      const capture = new MediaRecorder(input);
      const chunks: Blob[] = [];
      recorder.current = capture;
      capture.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      capture.onerror = () => {
        capture.onstop = null;
        release();
        if (mounted.current) {
          setState('idle');
          setMessage('录音中断，请检查麦克风后重录。');
        }
      };
      capture.onstop = async () => {
        release();
        if (!mounted.current) return;
        setState('processing');
        try {
          const file = await toWave(chunks);
          if (mounted.current) setRecording(file);
        } catch {
          if (mounted.current) setMessage('无法读取这段录音，请重新录制。');
        } finally {
          if (mounted.current) setState('idle');
        }
      };
      capture.start(1000);
      setRecording(undefined);
      setState('recording');
      timeout.current = setTimeout(stop, 14 * 60_000 + 55_000);
    } catch (error) {
      release();
      if (!mounted.current) return;
      setState('idle');
      setMessage(error instanceof DOMException && error.name === 'NotAllowedError'
        ? '麦克风权限被拒绝。可在浏览器中允许麦克风，或直接导入文件。'
        : '无法打开麦克风。请检查设备，或直接导入文件。');
    }
  }

  return <div className="recording">
    <h3>麦克风录音</h3>
    {state === 'recording'
      ? <button className="record-control" data-recording="true" type="button" onClick={stop}>停止录音</button>
      : <button className="record-control" type="button" disabled={disabled || state !== 'idle'} onClick={() => void start()}>
        {recording ? '重新录音' : '开始录音'}
      </button>}
    <p role="status">{message || {
      idle: recording ? '录音已就绪，可先回听。' : '',
      permission: '正在等待麦克风授权…', recording: '正在录音…', processing: '正在准备原声…',
    }[state]}</p>
    {recording && preview && <div className="recording-preview">
      <audio controls aria-label="本次录音预览" src={preview} />
      <button type="button" disabled={disabled || state !== 'idle'} onClick={() => onSelect(recording)}>转写录音</button>
    </div>}
  </div>;
}
