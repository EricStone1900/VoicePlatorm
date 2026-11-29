class LivePcm extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.samples = options.processorOptions.samples;
    this.buffer = new ArrayBuffer(this.samples * 2);
    this.view = new DataView(this.buffer);
    this.offset = 0;
    this.stopped = false;
    this.port.onmessage = event => {
      if (event.data !== 'finish') return;
      this.stopped = true;
      if (this.offset) {
        const tail = this.buffer.slice(0, this.offset * 2);
        this.port.postMessage(tail, [tail]);
      }
      this.port.postMessage('flushed');
    };
  }

  process(inputs) {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      const clipped = Math.max(-1, Math.min(1, sample));
      this.view.setInt16(this.offset++ * 2, Math.round(clipped * 32767), true);
      if (this.offset === this.samples) {
        this.port.postMessage(this.buffer, [this.buffer]);
        this.buffer = new ArrayBuffer(this.samples * 2);
        this.view = new DataView(this.buffer);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('live-pcm', LivePcm);
