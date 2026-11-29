import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { statusSchema } from '../../../packages/contracts/status.ts';
import { Transcription } from './Transcription.tsx';
import './style.css';

function Workbench() {
  const [status, setStatus] = useState('正在检查本地推理服务…');
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/status', { signal: controller.signal })
      .then(async (response) => {
        const result = statusSchema.parse(await response.json());
        setStatus(result.worker === 'ready' ? '本地推理服务已连接' : '本地推理服务暂不可用');
      })
      .catch(() => {
        if (!controller.signal.aborted) setStatus('连接失败，请检查本地服务后刷新。');
      });
    return () => controller.abort();
  }, []);
  return <main>
    <header><h1>本地语音工作台</h1></header>
    <p role="status">{status}</p>
    <Transcription />
  </main>;
}

createRoot(document.getElementById('root')!).render(<Workbench />);

