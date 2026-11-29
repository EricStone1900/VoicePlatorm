import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import type { LiveEngine } from '../application/live.ts';

export function livePython(python: string, worker: string, model: string): LiveEngine {
  let child: ChildProcessWithoutNullStreams | undefined;
  let pending: { resolve(text: string): void; reject(error: Error): void; timeout: ReturnType<typeof setTimeout> } | undefined;

  function fail(message: string) {
    if (!pending) return;
    const request = pending;
    pending = undefined;
    clearTimeout(request.timeout);
    request.reject(new Error(message));
  }

  function start() {
    const process = spawn(python, [worker, 'live', model]);
    process.stderr.resume();
    process.stdin.on('error', () => fail('无法向实时识别进程发送音频。'));
    process.on('error', () => fail('无法启动实时识别进程。'));
    process.on('close', () => fail('实时识别进程已退出。'));
    const lines = createInterface({ input: process.stdout });
    lines.on('line', line => {
      try {
        const result = JSON.parse(line);
        if (result.version !== 1 || !result.ok || typeof result.text !== 'string') {
          fail(typeof result.error === 'string' ? result.error : '实时识别响应无效。');
          return;
        }
        if (!pending) return;
        const request = pending;
        pending = undefined;
        clearTimeout(request.timeout);
        request.resolve(result.text);
      } catch {
        fail('实时识别响应无法读取。');
      }
    });
    return process;
  }

  return {
    recognize(pcm) {
      child ??= start();
      return new Promise((resolve, reject) => {
        const timeout = setTimeout(() => {
          fail('实时识别超时，请重试。');
          child?.kill();
        }, 30_000);
        pending = { resolve, reject, timeout };
        child!.stdin.write(pcm.toString('base64') + '\n');
      });
    },
    async close() {
      fail('实时识别已结束。');
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      const process = child;
      const exited = new Promise<void>(resolve => process.once('close', () => resolve()));
      child.kill();
      await exited;
    },
  };
}
