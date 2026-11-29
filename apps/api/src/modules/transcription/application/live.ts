export interface LiveEngine {
  recognize(pcm: Buffer): Promise<string>;
  close(): void | Promise<void>;
}

const CHUNK_BYTES = 8_000;
const MAX_CHUNKS = 3_600;
const FIRST_PREVIEW = 4;
const PREVIEW_INTERVAL = 8;
const SEGMENT_LIMIT = 48;
const SILENCE_CHUNKS = 5;

export function createLiveSession(engine: LiveEngine) {
  let next = 0;
  let draft: { id: number; text: string } | undefined;
  let error: string | undefined;
  let segmentId = 0;
  let silence = 0;
  let current: Buffer[] = [];
  let active: Promise<void> | undefined;
  let finishing = false;
  let shortPacket = false;
  const original: Buffer[] = [];
  let closed = false;
  const finals: { id: number; text: string }[] = [];
  const pending: { id: number; audio: Buffer }[] = [];
  const listeners = new Set<() => void>();
  let previewPending = false;

  function snapshot() {
    return { next, segments: finals, draft: draft?.text ?? '', ...(error ? { error } : {}) };
  }

  function publish() {
    for (const listener of listeners) listener();
  }

  async function drain() {
    try {
      while (!closed && (pending.length || previewPending)) {
        const final = pending.shift();
        const id = final?.id ?? segmentId;
        const audio = final?.audio ?? Buffer.concat(current);
        if (!final) previewPending = false;
        const text = (await engine.recognize(audio)).trim();
        if (closed) break;
        if (final) {
          if (text) finals.push({ id, text });
          if (draft?.id === id) draft = undefined;
        } else if (text && (id === segmentId || pending.some(segment => segment.id === id))) {
          draft = { id, text };
        }
        publish();
      }
    } catch (cause) {
      if (!closed) {
        error = cause instanceof Error ? cause.message : '实时识别失败。';
        publish();
      }
    }
  }

  function process() {
    if (!active && !closed && !error && (pending.length || previewPending)) {
      active = drain().finally(() => { active = undefined; });
    }
    return active;
  }

  function finalizeSegment() {
    if (current.length) pending.push({ id: segmentId++, audio: Buffer.concat(current) });
    current = [];
    silence = 0;
    previewPending = false;
  }

  function ingest(sequence: number, pcm: Buffer) {
    if (closed || error || sequence < next) return;
    if (finishing || shortPacket) throw new Error('会话已收到最后一块音频。');
    if (sequence !== next) throw new Error('音频序号不连续，请重新连接补传。');
    if (!pcm.length || pcm.length > CHUNK_BYTES || pcm.length % 2 !== 0 || next >= MAX_CHUNKS) throw new Error('录音音频长度或格式无效。');
    next++;
    shortPacket = pcm.length < CHUNK_BYTES;
    original.push(pcm);
    let energy = 0;
    for (let offset = 0; offset < pcm.length; offset += 2) {
      energy += pcm.readInt16LE(offset) ** 2;
    }
    const voiced = energy > (pcm.length / 2) * 230 ** 2;
    if (voiced || current.length) {
      current.push(pcm);
      silence = voiced ? 0 : silence + 1;
      if (silence >= SILENCE_CHUNKS || current.length >= SEGMENT_LIMIT) {
        finalizeSegment();
      } else if (current.length >= FIRST_PREVIEW && (current.length - FIRST_PREVIEW) % PREVIEW_INTERVAL === 0) {
        previewPending = true;
      }
    }
    publish();
    void process();
  }

  return {
    snapshot, ingest, notify: publish,
    async finish(expected: number) {
      if (closed || next !== expected || !original.length) throw new Error('未收到完整录音。');
      finishing = true;
      finalizeSegment();
      await process();
      // A preview can finish just before the tail is queued.
      await process();
      const text = finals.map(segment => segment.text).join('\n');
      if (closed || error || !text) throw new Error(error ?? '没有识别到可保存的语音。');
      return { text, pcm: Buffer.concat(original) };
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      closed = true;
      listeners.clear();
      return engine.close();
    },
  };
}
