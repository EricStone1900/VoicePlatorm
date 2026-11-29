"""Read-only loopback diagnostic service."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from html import escape
from pathlib import Path
import json
from urllib.parse import urlsplit

from models import MODELS, ROOT

SAMPLES = {"vivian": "预设 · Vivian", "ryan": "预设 · Ryan", "reference": "官方参考音频", "clone": "克隆 · 新文本"}


def ready(name):
    folder = ROOT / "models" / name
    try:
        info = json.loads((folder / "verified.json").read_text())
        return bool(info["files"]) and all((folder / f).stat().st_size == size for f, size in info["files"].items())
    except (OSError, KeyError, ValueError):
        return False


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = urlsplit(self.path).path
        if path == "/":
            rows = "".join(f"<tr><td>{name}</td><td>{'权重已校验' if ready(name) else '缺少已校验权重'}</td></tr>" for name in MODELS.values())
            clips = "".join(f'<section><label>{label}<audio controls preload="none" src="/audio/{key}"></audio></label></section>'
                            for key, label in SAMPLES.items() if (ROOT / "audio" / f"{key}.wav").is_file())
            results = []
            for key in MODELS:
                result = ROOT / f"{key}.json"
                if result.is_file():
                    results.append(f"<details><summary>{key} 实测记录</summary><pre>{escape(result.read_text())}</pre></details>")
            page = (Path(__file__).with_name("index.html").read_text()
                    .replace("{{rows}}", rows).replace("{{clips}}", clips).replace("{{results}}", "".join(results)))
            data, mime = page.encode(), "text/html; charset=utf-8"
        elif path.startswith("/audio/") and path[7:] in SAMPLES:
            try:
                data = (ROOT / "audio" / (path[7:] + ".wav")).read_bytes()
            except FileNotFoundError:
                return self.send_error(404)
            mime = "audio/wav"
        else:
            return self.send_error(404)
        self.send_response(200)
        self.send_header("Content-Type", mime)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)


if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", 8765), Handler).serve_forever()
