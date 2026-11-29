import { useEffect, useRef, useState } from 'react';
import { liveChunkSamples, liveMaxChunks, liveRate, liveSnapshot } from '../../../packages/contracts/live-transcription.ts';

type Captions = ReturnType<typeof liveSnapshot.parse>;

function connectLive(onSnapshot: (state: Captions) => void, onConnection: (connected: boolean) => void, onFailure: (message: string) => void, onSaved: (id: string) => void) {
  const url = new URL('/api/v1/live/' + crypto.randomUUID(), location.href);
  url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let socket: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let received = false;
  let closed = false;
  let next = 0;
  let finishing = false;
  let lastFinishSocket: WebSocket | undefined;
  let finishTimeout: ReturnType<typeof setTimeout> | undefined;
  const unconfirmed = new Map<number, ArrayBuffer>();

  function sendFinish() {
    if (finishing && received && socket?.readyState === WebSocket.OPEN && socket !== lastFinishSocket) {
      socket.send(JSON.stringify({ finish: next }));
      lastFinishSocket = socket;
    }
  }

  function connect() {
    const connection = new WebSocket(url);
    socket = connection;
    received = false;
    connection.onmessage = event => {
      const parsed = liveSnapshot.safeParse(JSON.parse(event.data));
      if (!parsed.success) return;
      const state = parsed.data;
      onSnapshot(state);
      if (state.saved) {
        onSaved(state.saved);
        return;
      }
      if (state.error) {
        onFailure(state.error);
        return;
      }
      for (const sequence of unconfirmed.keys()) {
        if (sequence < state.next) unconfirmed.delete(sequence);
      }
      if (!received) {
        if (state.next !== (unconfirmed.keys().next().value ?? next)) {
          onFailure('实时会话已失效，请重新录音。');
          return;
        }
        received = true;
        onConnection(true);
        for (const payload of unconfirmed.values()) connection.send(payload);
        sendFinish();
      }
    };
    connection.onclose = () => {
      if (closed) return;
      received = false;
      onConnection(false);
      timer = setTimeout(connect, 400);
    };
  }

  function close() {
    closed = true;
    clearTimeout(timer);
    clearTimeout(finishTimeout);
    if (!finishing && socket?.readyState === WebSocket.OPEN) socket.send('stop');
    if (socket && socket.readyState < WebSocket.CLOSING) socket.close();
    unconfirmed.clear();
  }

  connect();
  return {
    close,
    finish() {
      if (closed || finishing) return;
      if (!next) { onFailure('录音太短，请重试。'); return; }
      finishing = true;
      finishTimeout = setTimeout(() => onFailure('等待保存超时，请检查转写记录。'), 60_000);
      sendFinish();
    },
    send(pcm: ArrayBuffer) {
      if (closed) return;
      if (next >= liveMaxChunks) {
        onFailure('已达到 15 分钟录音上限。');
        return;
      }
      if (unconfirmed.size >= 100) {
        onFailure('连接中断时间过长，请重新录音。');
        return;
      }
      const packet = new ArrayBuffer(4 + pcm.byteLength);
      new DataView(packet).setUint32(0, next, true);
      new Uint8Array(packet, 4).set(new Uint8Array(pcm));
      unconfirmed.set(next++, packet);
      if (received && socket?.readyState === WebSocket.OPEN) socket.send(packet);
    },
  };
}

export function LiveRecording({ disabled, onBusy, onSaved }: {
  disabled: boolean;
  onBusy(busy: boolean): void;
  onSaved(id: string): void;
}) {
  const [status, setStatus] = useState('');
  const [phase, setPhase] = useState<'idle' | 'opening' | 'recording' | 'saving'>('idle');
  const [captions, setCaptions] = useState<Captions>();
  const cleanup = useRef<() => void>(() => {});
  const run = useRef(0);
  const flush = useRef<() => void>(() => {});

  useEffect(() => { onBusy(phase !== 'idle'); }, [phase, onBusy]);

  useEffect(() => () => {
    run.current++;
    cleanup.current();
  }, []);

  function stop(message = '实时录音已停止。') {
    run.current++;
    cleanup.current();
    setPhase('idle');
    setStatus(message);
  }

  async function start() {
    const attempt = ++run.current;
    setPhase('opening');
    setStatus('正在等待麦克风授权…');
    setCaptions(undefined);
    let input: MediaStream | undefined;
    let context: AudioContext | undefined;
    let flushTimeout: ReturnType<typeof setTimeout> | undefined;
    let transport: ReturnType<typeof connectLive> | undefined;
    function release() {
      clearTimeout(flushTimeout);
      transport?.close();
      input?.getTracks().forEach(track => track.stop());
      if (context && context.state !== 'closed') void context.close();
    }
    cleanup.current = release;
    try {
      input = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (run.current !== attempt) { release(); return; }
      context = new AudioContext({ sampleRate: liveRate });
      await context.audioWorklet.addModule(new URL('./live-pcm.js', import.meta.url));
      await context.resume();
      if (run.current !== attempt) { release(); return; }
      const output = new AudioWorkletNode(context, 'live-pcm', {
        numberOfOutputs: 0, channelCount: 1, channelCountMode: 'explicit',
        processorOptions: { samples: liveChunkSamples },
      });
      transport = connectLive(setCaptions, connected => {
        setStatus(connected ? '正在实时录音…' : '连接中断，正在重连并补传音频…');
      }, stop, id => {
        stop('实时录音已保存。');
        onSaved(id);
      });
      output.port.onmessage = event => {
        if (event.data === 'flushed') {
          clearTimeout(flushTimeout);
          input?.getTracks().forEach(track => track.stop());
          if (context && context.state !== 'closed') void context.close();
          transport?.finish();
        } else {
          transport?.send(event.data);
        }
      };
      flush.current = () => {
        setPhase('saving');
        setStatus('正在处理最后一句并保存原声…');
        output.port.postMessage('finish');
        flushTimeout = setTimeout(() => stop('无法读取最后一块音频，请重试。'), 5_000);
      };
      context.createMediaStreamSource(input).connect(output);
      setStatus('正在连接实时转写…');
      setPhase('recording');
    } catch (error) {
      if (run.current !== attempt) return;
      stop(error instanceof DOMException && error.name === 'NotAllowedError'
        ? '麦克风权限被拒绝。可在浏览器中允许麦克风，或直接导入文件。'
        : '无法开始实时录音，请检查麦克风或改用录完再转。');
    }
  }

  return <div className="recording live-recording">
    <h3>麦克风录音</h3>
    {phase === 'recording'
      ? <button className="record-control" data-recording="true" type="button" onClick={() => flush.current()}>停止录音</button>
      : <button className="record-control" type="button" disabled={disabled || phase !== 'idle'} onClick={() => void start()}>开始实时录音</button>}
    <p role="status">{status}</p>
    {captions && <div className="live-captions" aria-label="实时字幕">
      {captions.segments.map(segment => <p key={segment.id} data-segment={segment.id}>{segment.text}</p>)}
      {captions.draft && <p className="live-draft"><span>临时字幕</span> {captions.draft}</p>}
    </div>}
  </div>;
}
