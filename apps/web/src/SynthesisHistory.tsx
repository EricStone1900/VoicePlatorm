import { useEffect, useState } from 'react';
import { z } from 'zod';
import { synthesisJobSchema, type SynthesisJob } from '../../../packages/contracts/synthesis.ts';

export function SynthesisHistory({ completed }: { completed?: string }) {
  const [versions, setVersions] = useState<SynthesisJob[]>([]);
  const [status, setStatus] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [revision, refresh] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/v1/syntheses', { signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('History unavailable');
        const result = z.array(synthesisJobSchema).parse(await response.json());
        if (!controller.signal.aborted) {
          setVersions(result);
          setStatus('ready');
        }
      })
      .catch(() => { if (!controller.signal.aborted) setStatus('failed'); });
    return () => controller.abort();
  }, [completed, revision]);

  return <section className="synthesis-history" aria-labelledby="synthesis-history-title">
    <h3 id="synthesis-history-title">配音历史</h3>
    {status === 'loading' && <p role="status">正在读取配音历史…</p>}
    {status === 'failed' && <>
      <p role="status">无法读取配音历史。</p>
      <button type="button" onClick={() => refresh(value => value + 1)}>重新读取</button>
    </>}
    {status === 'ready' && !versions.length && <p>成功生成的配音会保存在这里。</p>}
    <ul className="versions">{versions.map(version => <li key={version.id} data-voice={version.voiceName}>
      <p><strong>{version.voiceName}</strong></p>
      <p className="version-text">{version.text}</p>
      <audio controls preload="none" aria-label={version.voiceName + ' 历史配音'}
        src={'/api/v1/syntheses/' + version.id + '/audio'} />
    </li>)}</ul>
  </section>;
}
