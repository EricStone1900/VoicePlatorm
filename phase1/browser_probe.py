"""Measure visible first-caption latency on loopback with a real Chrome renderer."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import subprocess
import tempfile
import threading

os.environ["HF_HUB_OFFLINE"] = "1"
import numpy as np
from scipy.io import wavfile
from mlx_audio.stt import load
from models import ROOT, MODELS

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
PAGE = b"""<!doctype html><meta charset=utf-8><p id="caption"></p><script>
(async () => {
  const prefix = await (await fetch('/fixture')).arrayBuffer();
  const start = performance.now();
  await new Promise(resolve => setTimeout(resolve, 2000));
  const response = await fetch('/recognize', {method: 'POST', body: prefix});
  const text = await response.text();
  document.querySelector('#caption').textContent = text;
  await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  await fetch('/result', {method: 'POST', body: JSON.stringify({
    text, first_visible_seconds: (performance.now()-start)/1000
  })});
})();
</script>"""


def measure(key):
    sr, data = wavfile.read(ROOT / "audio/sample.wav")
    active = np.flatnonzero(np.abs(data.astype(float)) > 64)
    prefix = data[active[0]:active[0]+2*sr].astype("<i2").tobytes()
    assert sr == 16000 and len(prefix) == 64000
    model = load(str(ROOT / "models" / MODELS[key]))
    def recognize(block):
        pcm = np.frombuffer(block, dtype="<i2").astype(np.float32) / 32768
        return model.generate(pcm, language="Chinese", max_tokens=64).text
    recognize(prefix)
    finished = threading.Event()
    result = {}

    class Handler(BaseHTTPRequestHandler):
        def reply(self, data, mime):
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_GET(self):
            if self.path == "/":
                self.reply(PAGE, "text/html")
            elif self.path == "/fixture":
                self.reply(prefix, "application/octet-stream")
            else:
                self.send_error(404)

        def do_POST(self):
            size = int(self.headers.get("Content-Length", 0))
            if size <= 0 or size > len(prefix):
                return self.send_error(400)
            body = self.rfile.read(size)
            if self.path == "/recognize" and body == prefix:
                self.reply(recognize(body).encode(), "text/plain; charset=utf-8")
            elif self.path == "/result":
                payload = json.loads(body)
                if not payload["text"].strip() or not isinstance(payload["first_visible_seconds"], (float, int)):
                    return self.send_error(400)
                result.update(payload)
                self.reply(b"ok", "text/plain")
                finished.set()
            else:
                self.send_error(404)

    with tempfile.TemporaryDirectory() as profile, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        chrome = subprocess.Popen([CHROME, "--headless", "--no-first-run", "--disable-background-networking",
                                   "--disable-gpu", "--disable-renderer-backgrounding",
                                   "--user-data-dir="+profile, f"http://127.0.0.1:{server.server_port}"],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        try:
            if not finished.wait(30):
                raise TimeoutError("Chrome did not report first paint")
        finally:
            chrome.terminate()
            chrome.wait(timeout=10)
            server.shutdown()
    return result


if __name__ == "__main__":
    results = {key: measure(key) for key in ["asr-small", "asr-large"]}
    (ROOT / "browser.json").write_text(json.dumps(results, ensure_ascii=False, indent=2))
