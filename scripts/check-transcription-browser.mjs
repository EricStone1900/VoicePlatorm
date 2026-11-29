import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { cp, mkdtemp, readFile, rm, writeFile, symlink, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';

const directory = await mkdtemp(join(tmpdir(), 'voice-browser-'));
const chromePath = process.env.WORKBENCH_CHROME ??
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const sample = resolve('.phase1/audio/sample.wav');
const acceptance = process.argv.includes('--acceptance');
const v2Acceptance = process.argv.includes('--v2-acceptance');
const offline = acceptance || v2Acceptance;
const baselinePath = resolve(process.env.WORKBENCH_V1_SAMPLE ?? '.phase1/v1-acceptance-jgJP8s/data');
const baseline = { transcripts: [], syntheses: [] };
const testTts = process.argv.includes('--tts');
const testRecording = acceptance || process.argv.includes('--record');
const fileCorrection = '这是保存在本机的校对稿。';
const recordingCorrection = '这是麦克风录音的校对稿。';
const ttsSource = resolve(process.env.WORKBENCH_TTS_MODEL ?? '.phase1/models/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit');
const ttsLink = join(directory, 'tts-model');
const testPort = process.env.WORKBENCH_TEST_PORT ?? '18780';const origin = 'http://127.0.0.1:' + testPort;
const loopbackProfile = '(version 1)(allow default)(deny network*)' +
  '(allow network-bind (local ip "localhost:*"))' +
  '(allow network-inbound (local ip "localhost:*"))' +
  '(allow network-outbound (remote ip "localhost:*"))';
let api;
let chrome;
let socket;

async function until(check, timeout = 40_000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await check();
    if (result) return result;
    await delay(100);
  }
  throw new Error('Timed out waiting for expected browser state');
}

async function startApi(model = process.env.WORKBENCH_ASR_MODEL) {
  const args = [process.execPath, 'apps/api/dist/apps/api/src/bootstrap/main.js'];
  if (offline) args.unshift('/usr/bin/sandbox-exec', '-p', loopbackProfile);
  api = spawn(args[0], args.slice(1), {
    stdio: 'inherit',
    env: { ...process.env, WORKBENCH_PORT: testPort, WORKBENCH_DATA_DIR: join(directory, 'data'),
      ...(model ? { WORKBENCH_ASR_MODEL: model } : {}),
      ...(testTts ? { WORKBENCH_TTS_MODEL: ttsLink } : {}) },
  });
  await until(async () => {
    try { return (await fetch(origin)).ok; }
    catch { return false; }
  });
}

async function stop(child) {
  if (child && child.exitCode === null && child.signalCode === null) {
    const stopped = once(child, 'exit');
    child.kill();
    await stopped;
  }
}

try {
  if (v2Acceptance) {
    const { DatabaseSync } = await import('node:sqlite');
    const source = new DatabaseSync(join(baselinePath, 'index.sqlite'), { readOnly: true });
    try {
      assert.equal(source.prepare('PRAGMA user_version').get().user_version, 2);
      baseline.transcripts = source.prepare(`SELECT jobs.id, assetId, text FROM jobs JOIN transcripts
        ON transcripts.jobId = jobs.id WHERE state = 'completed'`).all();
      baseline.syntheses = source.prepare(`SELECT id, audioId AS assetId, text, voiceName FROM syntheses
        WHERE state = 'completed' AND preview = 0`).all();
      assert(baseline.transcripts.length > 0 && baseline.syntheses.length >= 2);
    } finally {
      source.close();
    }
    await cp(baselinePath, join(directory, 'data'), { recursive: true });
  }
  if (testTts) await symlink(ttsSource, ttsLink);
  await startApi();
  const profile = join(directory, 'chrome');
  chrome = spawn(chromePath, [
    '--headless', '--disable-gpu', '--no-first-run', '--disable-background-networking',
    '--remote-debugging-port=0', '--window-size=390,800', '--autoplay-policy=no-user-gesture-required',
    ...(testRecording ? [
      '--use-fake-device-for-media-stream', '--use-file-for-fake-audio-capture=' + sample,
    ] : []),
    '--user-data-dir=' + profile, 'about:blank',
  ], { stdio: 'ignore' });

  const port = await until(async () => {
    try { return (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n')[0]; }
    catch { return false; }
  });
  const targets = await (await fetch('http://127.0.0.1:' + port + '/json/list')).json();
  socket = new WebSocket(targets.find(target => target.type === 'page').webSocketDebuggerUrl);
  await once(socket, 'open');
  let sequence = 0;
  function send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++sequence;
      function receive(event) {
        const reply = JSON.parse(event.data);
        if (reply.id !== id) return;
        socket.removeEventListener('message', receive);
        if (reply.error) reject(new Error(reply.error.message));
        else resolve(reply.result);
      }
      socket.addEventListener('message', receive);
      socket.send(JSON.stringify({ id, method, params }));
    });
  }

  const externalRequests = [];
  if (offline) {
    socket.addEventListener('message', event => {
      const message = JSON.parse(event.data);
      if (message.method !== 'Fetch.requestPaused') return;
      const { requestId, request } = message.params;
      const url = new URL(request.url);
      if (url.origin === origin || ['blob:', 'data:'].includes(url.protocol)) {
        void send('Fetch.continueRequest', { requestId });
      } else {
        externalRequests.push(url.origin);
        void send('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
      }
    });
    await send('Fetch.enable', { patterns: [{ urlPattern: '*' }] });

  }

  async function evaluate(expression) {
    const response = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (response.exceptionDetails) throw new Error(response.exceptionDetails.text + ': ' + expression);
    return response.result.value;
  }

  async function openPage() {
    await send('Page.navigate', { url: origin + '/' });
    await until(async () => {
      try { return await evaluate("Boolean(document.querySelector('#audio-file'))"); }
      catch { return false; }
    });
  }

  async function upload(file) {
    const count = await evaluate("document.querySelectorAll('.jobs button').length");
    await until(() => evaluate("!document.querySelector('form button').disabled"));
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#audio-file' });
    await send('DOM.setFileInputFiles', { nodeId, files: [file] });
    await evaluate("document.querySelector('form').requestSubmit()");
    await until(() => evaluate(`document.querySelectorAll('.jobs button').length > ${count}`));
  }

  async function clickText(selector, text) {
    await evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].find(
      item => item.textContent === ${JSON.stringify(text)}).click()`);
  }
  async function playSynthesis(voice, kind) {
    await until(() => evaluate(`document.querySelector('.synthesis-result p')?.textContent.includes(
      ${JSON.stringify(voice + ' · ' + kind + ' · 音频已就绪')})`));
    await evaluate("void document.querySelector('.synthesis-result audio').play()");
    await until(() => evaluate("document.querySelector('.synthesis-result audio').currentTime > 0"));
  }

  async function typeText(selector, value) {
    await evaluate(`(() => {
      const field = document.querySelector(${JSON.stringify(selector)});
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
  }

  async function saveText(value) {
    await typeText('#transcript-copy', value);
    await evaluate("document.querySelector('.transcript-editor').requestSubmit()");
    await until(() => evaluate("document.querySelector('#save-message')?.textContent.includes('文稿已保存')"));
  }

  if (process.argv.includes('--live')) {
    await openPage();
    let recording = await readFile(sample);
    if (process.argv.includes('--short-phrases')) {
      const offset = recording.indexOf('data', 36) + 8;
      assert(offset > 44);
      const phrase = recording.subarray(offset, offset + 48_000);
      const gap = Buffer.alloc(56_000);
      const samples = Buffer.concat([phrase, gap, phrase, gap]);
      const header = Buffer.from(recording.subarray(0, offset));
      header.writeUInt32LE(samples.length, offset - 4);
      header.writeUInt32LE(header.length + samples.length - 8, 4);
      recording = Buffer.concat([header, samples]);
    }
    const fixture = recording.toString('base64');
    await evaluate(`void (() => {
      window.liveSockets = [];
      window.livePacketBytes = new Map();
      const NativeSocket = window.WebSocket;
      window.WebSocket = class extends NativeSocket {
        constructor(url) {
          super(url);
          window.liveSockets.push(this);
          this.addEventListener('message', event => {
            window.liveState = JSON.parse(event.data);
            if (window.liveState.draft && window.firstCaption === undefined) window.firstCaption = performance.now();
          });
        }
        send(payload) {
          if (payload instanceof ArrayBuffer) {
            window.firstPcm ??= performance.now();
            window.lastLivePacket = payload.slice(0);
            window.livePacketBytes.set(new DataView(payload).getUint32(0, true), payload.byteLength - 4);
          }
          return super.send(payload);
        }
      };
      navigator.mediaDevices.getUserMedia = async () => {
        const audio = new Audio('data:audio/wav;base64,' + ${JSON.stringify(fixture)});
        audio.loop = true;
        audio.muted = true;
        await audio.play();
        const stream = audio.captureStream();
        const track = stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => { stop(); audio.pause(); };
        return stream;
      };
      document.querySelectorAll('.recording-mode input')[1].click();
    })()`);
    await clickText('.live-recording button', '开始实时录音');
    if (process.argv.includes('--priority')) {
      let peakRssKiB = 0;
      function sampleRss() {
        const rows = execFileSync('/bin/ps', ['-ax', '-o', 'pid=,ppid=,rss='], { encoding: 'utf8' })
          .trim().split('\n').map(row => row.trim().split(/\s+/).map(Number));
        const used = rows.filter(([pid, parent]) => pid === api.pid || parent === api.pid)
          .reduce((sum, [, , rss]) => sum + rss, 0);
        peakRssKiB = Math.max(peakRssKiB, used);
      }
      const sampling = setInterval(sampleRss, 200);
      try {
        await until(() => evaluate("Boolean(document.querySelector('.live-draft'))"));
        const latency = await evaluate("Math.round(window.firstCaption - window.firstPcm)");
        await typeText('#synthesis-text', '你好，实时转写结束后继续配音。');
        await clickText('.synthesis button', '生成配音');
        await until(() => evaluate("document.querySelector('.synthesis-result p')?.textContent.includes('等待处理')"));
        const seen = await evaluate("window.liveState.segments.length");
        await until(() => evaluate(`window.liveState.segments.length > ${seen}`));
        assert(await evaluate("document.querySelector('.synthesis-result p')?.textContent.includes('等待处理')"));
        await clickText('.live-recording button', '停止录音');
        await until(() => evaluate("window.liveState?.saved"));
        await playSynthesis('Vivian', '配音');
        assert(peakRssKiB > 0);
        console.log(JSON.stringify({ priority: 'passed', peakApiAndWorkerRssMiB: Math.round(peakRssKiB / 1024), firstCaptionMsFromFirstPacket: latency }));
      } finally {
        clearInterval(sampling);
      }
    } else if (process.argv.includes('--tail')) {
      await until(() => evaluate("window.liveState?.next >= 1"));
      // The fixture's closing phrase ends just before the eight-second boundary.
      await delay(7_650);
      await clickText('.live-recording button', '停止录音');
      const saved = await until(() => evaluate("window.liveState?.saved"));
      const route = origin + '/api/v1/transcriptions/' + saved;
      const job = await (await fetch(route)).json();
      assert.match(job.text, /最后的数字.*(?:七[二两]九|729)/s);
      const audio = Buffer.from(await (await fetch(route + '/audio')).arrayBuffer());
      assert.equal(audio.toString('ascii', 0, 4), 'RIFF');
      assert(audio.length > 44 + 7 * 32000);
      const sentBytes = await evaluate('[...window.livePacketBytes.values()].reduce((sum, bytes) => sum + bytes, 0)');
      assert.equal(audio.length - 44, sentBytes, 'all PCM bytes sent before stopping are preserved');
      await stop(api);
      await startApi();
      await openPage();
      await until(() => evaluate(`[...document.querySelectorAll('.jobs button')].some(item => item.textContent.includes(${JSON.stringify(job.name)}))`));
      await evaluate(`[...document.querySelectorAll('.jobs button')].find(item => item.textContent.includes(${JSON.stringify(job.name)})).click()`);
      await until(() => evaluate(`document.querySelector('.copy')?.value === ${JSON.stringify(job.text)}`));
      await evaluate("void document.querySelector('.transcript audio').play()");
      await until(() => evaluate("document.querySelector('.transcript audio').currentTime > 0"));
      console.log('Chrome: stop saved the final phrase and all captured PCM bytes; transcript and original replay after restart');
    } else {
    await until(() => evaluate("Boolean(document.querySelector('.live-draft'))"));
    assert(await evaluate("document.querySelector('.live-recording button').textContent === '停止录音'"));
    const finalized = await until(() => evaluate("window.liveState?.segments[0]?.text"));
    await evaluate("window.liveSockets.at(-1).close()");
    await until(() => evaluate("window.liveSockets.length === 2 && window.liveSockets[1].readyState === 1"));
    await until(() => evaluate("Boolean(window.lastLivePacket) && new DataView(window.lastLivePacket).getUint32(0,true) < window.liveState.next"));
    await evaluate("window.liveSockets.at(-1).send(window.lastLivePacket)");
    await until(() => evaluate("Boolean(document.querySelector('.live-draft'))"));
    const segments = await evaluate("window.liveState.segments");
    assert.equal(segments[0].text, finalized);
    assert.equal(new Set(segments.map(segment => segment.id)).size, segments.length);
    await clickText('.live-recording button', '停止录音');
    console.log('Chrome: real Metal captions before stopping, stable finals, WebSocket reconnect and duplicate packet passed');
    }
  } else await verifyBatch();

  if (v2Acceptance) {
    for (const group of ['transcripts', 'syntheses']) {
      const route = group === 'transcripts' ? 'transcriptions' : group;
      for (const entry of baseline[group]) {
        const url = origin + '/api/v1/' + route + '/' + entry.id;
        const saved = await (await fetch(url)).json();
        assert.equal(saved.text, entry.text);
        if (entry.voiceName) assert.equal(saved.voiceName, entry.voiceName);
        const audio = await fetch(url + '/audio');
        assert(audio.ok);
        assert.deepEqual(Buffer.from(await audio.arrayBuffer()), await readFile(join(baselinePath, 'media', entry.assetId)));
      }
    }
    assert.deepEqual(externalRequests, []);
    console.log(`Offline V1 upgrade: ${baseline.transcripts.length} original recordings and transcripts, ${baseline.syntheses.length} synthesis snapshots; all audio matches byte for byte`);
  }

  async function verifyBatch() {
  await openPage();
  await evaluate("document.querySelector('form').requestSubmit()");
  await until(() => evaluate("document.querySelector('#file-message').textContent.includes('请选择')"));
  await upload(sample);
  await until(() => evaluate("document.querySelector('.copy')?.value.includes('我们在上海见面')"));
  assert(await evaluate('document.documentElement.scrollWidth <= window.innerWidth'));
  await stop(api);

  await startApi();
  await openPage();
  await until(() => evaluate("Boolean(document.querySelector('.jobs button'))"));
  await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 900, deviceScaleFactor: 1, mobile: false });
  assert(await evaluate(`(() => {
    const history = document.querySelector('.history').getBoundingClientRect();
    const work = document.querySelector('.work-area').getBoundingClientRect();
    const recording = document.querySelector('.recording').parentElement.getBoundingClientRect();
    const importing = document.querySelector('.import-audio').getBoundingClientRect();
    return history.width > 0 && history.right < work.left && history.top === work.top &&
      recording.right < importing.left && recording.top === importing.top;
  })()`));
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 800, deviceScaleFactor: 1, mobile: false });
  assert(await evaluate("document.querySelector('.jobs button').getClientRects().length === 0"));
  await send('Page.bringToFront');
  await evaluate("document.querySelector('.history-toggle').focus()");
  assert(await evaluate("document.activeElement === document.querySelector('.history-toggle')"));
  const enter = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 };
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyDown', text: '\r', unmodifiedText: '\r' });
  await send('Input.dispatchKeyEvent', { ...enter, type: 'keyUp' });
  await until(() => evaluate("document.querySelector('.history-toggle').getAttribute('aria-expanded') === 'true'"), 2000);
  assert(await evaluate("document.querySelector('.jobs button').getClientRects().length > 0"));
  await evaluate("document.querySelector('.jobs button').click()");
  await until(() => evaluate("document.querySelector('.history-toggle').getAttribute('aria-expanded') === 'false'"));
  assert(await evaluate("document.activeElement === document.querySelector('.work-area')"));
  await until(() => evaluate("document.querySelector('.copy')?.value.includes('最后的数字是七二九')"));
  await evaluate("void document.querySelector('audio').play().catch(() => undefined)");
  await until(() => evaluate("document.querySelector('audio').currentTime > 0"));
  console.log('Chrome: desktop sidebar, narrow keyboard disclosure, real inference and restart playback passed');

  if (acceptance || process.argv.includes('--edit')) {
    const correction = fileCorrection;
    await saveText(correction);
    await stop(api);
    await startApi();
    await openPage();
    await until(() => evaluate("Boolean(document.querySelector('.jobs button'))"));
    await evaluate("document.querySelector('.jobs button').click()");
    await until(() => evaluate(`document.querySelector('.copy')?.value === ${JSON.stringify(correction)}`));
    await evaluate("void document.querySelector('.transcript audio').play()");
    await until(() => evaluate("document.querySelector('.transcript audio').currentTime > 0"));
    console.log('Chrome: edited transcript and original audio survived restart');
  }

  if (process.argv.includes('--clone')) {
    const name = '本机验收音色';
    const transcript = 'Okay. Yeah. I resent you. I love you. I respect you. But you know what? You blew it! And thanks to you.';
    await evaluate("document.querySelector('.voice-clone summary').click()");
    const { root } = await send('DOM.getDocument');
    const { nodeId } = await send('DOM.querySelector', { nodeId: root.nodeId, selector: '#clone-file' });
    await send('DOM.setFileInputFiles', { nodeId, files: [resolve('.phase1/audio/reference.wav')] });
    await typeText('#clone-reference', transcript);
    await evaluate("document.querySelector('#clone-authorized').click()");
    await clickText('.voice-clone button', '生成克隆试听');
    await until(() => evaluate("Boolean(document.querySelector('.voice-clone audio'))"), 60_000);
    await evaluate("void document.querySelector('.voice-clone audio').play()");
    await until(() => evaluate("document.querySelector('.voice-clone audio').currentTime > 0"));
    await clickText('.voice-clone button', '保存音色');
    await until(() => evaluate("document.querySelector('.voice-clone [role=status]').textContent.includes('请输入')"));
    assert(await evaluate("Boolean(document.querySelector('.voice-clone audio'))"));
    await evaluate(`(() => {
      const field = document.querySelector('#clone-name');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(name)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await clickText('.voice-clone button', '保存音色');
    await until(() => evaluate("document.querySelector('.voice-clone [role=status]').textContent.includes('音色已保存')"));
    const [saved] = await (await fetch(origin + '/api/v1/voices')).json();
    assert.equal(saved.name, name);
    await stop(api);
    await startApi();
    await openPage();
    await until(() => evaluate(`Boolean(document.querySelector('input[value="${saved.id}"]'))`));
    await evaluate(`document.querySelector('input[value="${saved.id}"]').click()`);
    await typeText('#synthesis-text', '你好，这是重新打开后的新配音。');
    await clickText('.synthesis button', '生成配音');
    await playSynthesis(name, '配音');
    await until(() => evaluate("Boolean(document.querySelector('.jobs button'))"));
    await evaluate("document.querySelector('.jobs button').click()");
    await clickText('.transcript button', '用此文稿配音');
    await until(() => evaluate("document.querySelector('#synthesis-text').value.includes('最后的数字')"));
    await clickText('.synthesis button', '生成配音');
    await until(() => evaluate("document.querySelector('.synthesis-result p').textContent.includes('等待处理') || document.querySelector('.synthesis-result p').textContent.includes('正在生成')"));
    await playSynthesis(name, '配音');
    if (process.argv.includes('--remove')) {
      const referencePath = resolve('.phase1/audio/reference.wav');
      const sourceBytes = await readFile(referencePath);
      await upload(referencePath);
      await until(() => evaluate("document.querySelector('.copy')?.value.includes('I respect you')"));
      const [record] = await (await fetch(origin + '/api/v1/transcriptions')).json();
      await clickText('.transcript button', '移除工作台原声');
      await until(() => evaluate("document.querySelector('.original-dialog').open"));
      await clickText('.original-dialog button', '取消');
      assert(await evaluate("Boolean(document.querySelector('.transcript audio'))"));
      await clickText('.transcript button', '移除工作台原声');
      await clickText('.original-dialog button', '移除原声');
      await until(() => evaluate("document.querySelector('.transcript').textContent.includes('工作台原声已移除')"));
      assert.equal((await fetch(origin + '/api/v1/transcriptions/' + record.id + '/audio')).status, 404);
      assert.deepEqual(await readFile(referencePath), sourceBytes);
      const preserved = await (await fetch(origin + '/api/v1/syntheses')).json();
      assert(preserved.length >= 2);
      assert((await fetch(origin + '/api/v1/syntheses/' + preserved[0].id + '/audio')).ok);
      assert(await evaluate("document.querySelector('.copy').value.includes('I respect you')"));
      await clickText('.transcript button', '用此文稿配音');
      await typeText('#synthesis-text', '移除原声后，这个音色仍然可以使用。');
      await clickText('.synthesis button', '生成配音');
      await until(() => evaluate("document.querySelector('.synthesis-result p').textContent.includes('等待处理') || document.querySelector('.synthesis-result p').textContent.includes('正在生成')"));
      await playSynthesis(name, '配音');
      console.log('Chrome: guarded original removal preserves the source file, transcript, historical audio and cloned voice');
    }
    console.log('Chrome: authorized clone preview, empty name recovery, restart, new text and existing transcript playback passed');
  }

  if (testTts) {
    const original = await evaluate("document.querySelector('.copy').value");
    await clickText('.transcript button', '用此文稿配音');
    await until(() => evaluate(`document.querySelector('#synthesis-text').value === ${JSON.stringify(original)}`));
    await clickText('.synthesis button', '试听所选音色');
    await playSynthesis('Vivian', '试听');
    await evaluate("document.querySelector('input[value=ryan]').click()");
    await clickText('.synthesis button', '试听所选音色');
    await playSynthesis('Ryan', '试听');
    const typed = '你好，这是一段新输入的配音。';
    await evaluate(`(() => {
      const field = document.querySelector('#synthesis-text');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(typed)});
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await unlink(ttsLink);
    await clickText('.synthesis button', '生成配音');
    await until(() => evaluate("document.querySelector('.synthesis-result p')?.textContent.includes('缺少本地')"));
    assert.equal(await evaluate("document.querySelector('#synthesis-text').value"), typed);
    assert(await evaluate("document.querySelector('input[value=ryan]').checked"));
    await symlink(ttsSource, ttsLink);
    await clickText('.synthesis button', '重试此任务');
    await playSynthesis('Ryan', '配音');
    await clickText('.transcript button', '用此文稿配音');
    await until(() => evaluate(`document.querySelector('#synthesis-text').value === ${JSON.stringify(original)}`));
    await evaluate("document.querySelector('input[value=vivian]').click()");
    await clickText('.synthesis button', '生成配音');
    await playSynthesis('Vivian', '配音');
    console.log('Chrome: both voice previews, free text, transcript handoff, TTS failure, retry and playback passed');
  }

  if (testRecording) {
    // Pausing identical playback keeps Chrome's acoustic echo cancellation from removing the fixture.
    await evaluate("document.querySelectorAll('audio').forEach(audio => audio.pause())");
    await delay(500);
    await send('Browser.setPermission', { permission: { name: 'microphone' }, setting: 'granted', origin });
    if (acceptance) {
      const fixture = (await readFile(sample)).toString('base64');
      await evaluate(`void (navigator.mediaDevices.getUserMedia = async () => {
        const audio = new Audio('data:audio/wav;base64,' + ${JSON.stringify(fixture)});
        audio.loop = true;
        audio.muted = true;
        await audio.play();
        const stream = audio.captureStream();
        const track = stream.getAudioTracks()[0];
        const stop = track.stop.bind(track);
        track.stop = () => { stop(); audio.pause(); };
        return stream;
      })`);
    }
    await evaluate("document.querySelector('.recording button').click()");
    await until(() => evaluate("document.querySelector('.recording button').textContent === '停止录音'"));
    await delay(7500);
    await evaluate("document.querySelector('.recording button').click()");
    await until(() => evaluate("Boolean(document.querySelector('.recording-preview audio'))"));
    await evaluate("void document.querySelector('.recording-preview audio').play()");
    await until(() => evaluate("document.querySelector('.recording-preview audio').currentTime > 0"));
    await evaluate("document.querySelector('.recording-preview button').click()");
    await until(() => evaluate("document.querySelector('.copy')?.value.includes('我们在上海见面')"));
    if (acceptance) await saveText(recordingCorrection);
    await send('Browser.setPermission', { permission: { name: 'microphone' }, setting: 'denied', origin });
    await openPage();
    await until(() => evaluate("document.querySelector('.recording button')?.textContent === '开始录音'"));
    await evaluate("document.querySelector('.recording button').click()");
    await until(() => evaluate("document.querySelector('.recording p').textContent.includes('权限被拒绝')"));
    const broken = join(directory, 'broken.wav');
    await writeFile(broken, 'invalid audio');
    await upload(broken);
    await until(() => evaluate("document.querySelector('.transcript [role=status]')?.textContent.includes('无法解码')"));
    assert(await evaluate("Boolean([...document.querySelectorAll('.transcript button')].find(button => button.textContent === '重新选择文件'))"));
    await upload(resolve('.phase1/audio/mixed.wav'));
    await until(() => evaluate("document.querySelector('.copy')?.value.includes('会议记录')"));
    console.log('Chrome: microphone permission, recording preview, real ASR, denial and broken-file recovery passed');
  }

  if (acceptance || process.argv.includes('--history')) {
    const first = '这是语音工作台保存的第一份配音。';
    const second = '这是修改后保存的第二份配音。';
    for (const [text, id, name] of [[first, 'vivian', 'Vivian'], [second, 'ryan', 'Ryan']]) {
      await saveText(text);
      await clickText('.transcript button', '用此文稿配音');
      await until(() => evaluate(`document.querySelector('#synthesis-text').value === ${JSON.stringify(text)}`));
      await evaluate(`document.querySelector('input[value=${id}]').click()`);
      await clickText('.synthesis button', '生成配音');
      await playSynthesis(name, '配音');
    }
    await stop(api);
    await startApi();
    await openPage();
    for (const [text, name] of [[first, 'Vivian'], [second, 'Ryan']]) {
      const selector = `.versions li[data-voice="${name}"]`;
      await until(() => evaluate(`document.querySelector(${JSON.stringify(selector)} + ' .version-text')?.textContent === ${JSON.stringify(text)}`));
      const player = JSON.stringify(selector + ' audio');
      await evaluate(`void document.querySelector(${player}).play()`);
      await until(() => evaluate(`document.querySelector(${player}).currentTime > 0`));
      await evaluate(`document.querySelector(${player}).pause()`);
    }
    const versions = await (await fetch(origin + '/api/v1/syntheses')).json();
    assert.equal(versions.length, 2);
    assert.equal(versions[0].transcriptId, versions[1].transcriptId);
    assert.notEqual(versions[0].id, versions[1].id);
    await until(() => evaluate("Boolean(document.querySelector('.jobs button'))"));
    await evaluate("document.querySelector('.jobs button').click()");
    await until(() => evaluate(`document.querySelector('.copy')?.value === ${JSON.stringify(second)}`));
    console.log('Chrome: two immutable voice and text snapshots survived restart and played independently');
    if (acceptance) {
      for (const [name, text] of [['sample.wav', fileCorrection], ['录音-', recordingCorrection]]) {
        await evaluate(`[...document.querySelectorAll('.jobs button')].find(
          button => button.textContent.startsWith(${JSON.stringify(name)})).click()`);
        await until(() => evaluate(`document.querySelector('.copy')?.value === ${JSON.stringify(text)}`));
        await evaluate("void document.querySelector('.transcript audio').play()");
        await until(() => evaluate("document.querySelector('.transcript audio').currentTime > 0"));
        await evaluate("document.querySelector('.transcript audio').pause()");
      }
      assert.deepEqual(externalRequests, [], 'The V1 browser page must not request external resources');
      await evaluate('window.scrollTo(0, 0)');
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      await send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 1000, deviceScaleFactor: 1, mobile: false });
      await evaluate('window.scrollTo(0, 0)');
      const desktop = await send('Page.captureScreenshot', { format: 'png' });
      await stop(api);
      const output = await mkdtemp(resolve('.phase1/v1-acceptance-'));
      await cp(join(directory, 'data'), join(output, 'data'), { recursive: true });
      await writeFile(join(output, 'chrome.png'), Buffer.from(data, 'base64'));
      await writeFile(join(output, 'chrome-desktop.png'), Buffer.from(desktop.data, 'base64'));
      console.log('Offline V1 upgrade fixture (Chrome controlled microphone): ' + output);
    }
  }

  if (process.argv.includes('--reference')) {
    await upload(resolve('.phase1/audio/reference.wav'));
    await until(() => evaluate("document.querySelector('.copy')?.value.includes('I respect you')"));
    await stop(api);
    await startApi();
    await openPage();
    await until(() => evaluate("document.querySelector('.jobs button')?.textContent.includes('reference.wav')"));
    await evaluate("document.querySelector('.jobs button').click()");
    await until(() => evaluate("document.querySelector('.copy')?.value.includes('I respect you')"));
    await evaluate("void document.querySelector('audio').play().catch(() => undefined)");
    await until(() => evaluate("document.querySelector('audio').currentTime > 0"));
    console.log('Chrome: published human voice sample transcribed and replayed after restart');
  }

  if (process.argv.includes('--queue')) {
    const mixed = resolve('.phase1/audio/mixed.wav');
    const names = resolve('.phase1/audio/names.wav');
    await upload(mixed);
    await upload(names);
    await until(() => evaluate(`[...document.querySelectorAll('.jobs button')].some(
      button => button.textContent.includes('正在转写')) &&
      [...document.querySelectorAll('.jobs button')].some(button => button.textContent.includes('等待处理'))`));
    await until(() => evaluate(`['mixed.wav', 'names.wav'].every(name =>
      [...document.querySelectorAll('.jobs button')].some(button =>
        button.textContent.includes(name) && button.textContent.includes('已完成')))`));
    await stop(api);

    await startApi(join(directory, 'missing-model'));
    await openPage();
    const expected = 3 + Number(process.argv.includes('--reference')) + 3 * Number(testRecording);
    await until(() => evaluate(`document.querySelectorAll('.jobs button').length === ${expected}`));
    await upload(sample);
    await until(() => evaluate("document.querySelector('.transcript')?.textContent.includes('缺少本地')"));
    await stop(api);

    await startApi();
    await openPage();
    await until(() => evaluate(`Boolean([...document.querySelectorAll('.jobs button')].find(
      button => button.textContent.includes('转写失败')))`));
    await evaluate(`[...document.querySelectorAll('.jobs button')].find(
      button => button.textContent.includes('转写失败')).click()`);
    await evaluate("[...document.querySelectorAll('.transcript button')].find(button => button.textContent === '重新转写').click()");
    await until(() => evaluate("document.querySelector('.copy')?.value.includes('最后的数字是七二九')"));
    assert.equal(await evaluate("document.querySelectorAll('.jobs button').length"), expected + 1);
    console.log('Chrome: waiting, running, completion and successful retry without duplicate job passed');
  }
  }
} finally {
  socket?.close();
  await stop(chrome);
  await stop(api);
  await rm(directory, { recursive: true, force: true });
}
