"""Fetch public MLX snapshots and record verified revisions for offline use."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1] / ".phase1"
MODELS = {
    "asr-small": "Qwen3-ASR-0.6B-8bit",
    "asr-large": "Qwen3-ASR-1.7B-8bit",
    "preset": "Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit",
    "clone": "Qwen3-TTS-12Hz-1.7B-Base-8bit",
}


def valid(path, item):
    digest = item.get("lfs", {}).get("sha256")
    if not path.is_file() or path.stat().st_size != item["size"]:
        return False
    if digest:
        with path.open("rb") as stream:
            return hashlib.file_digest(stream, "sha256").hexdigest() == digest
    blob = path.read_bytes()
    return hashlib.sha1(f"blob {len(blob)}\0".encode() + blob).hexdigest() == item["blobId"]


def prepare(name):
    repo = "mlx-community/" + name
    folder = ROOT / "models" / name
    folder.mkdir(parents=True, exist_ok=True)
    pin = json.loads(Path(__file__).with_name("revisions.json").read_text())[name]
    meta = json.loads(subprocess.check_output(["curl", "-fsSL", "--retry", "3",
        f"https://huggingface.co/api/models/{repo}/revision/{pin}?blobs=true"]))
    revision = meta["sha"]
    if revision != pin:
        raise ValueError(f"Unexpected snapshot revision for {name}: {revision}")
    for item in meta["siblings"]:
        relative = item["rfilename"]
        if relative.startswith("."):
            continue
        target = folder / relative
        if not target.resolve().is_relative_to(folder.resolve()):
            raise ValueError(relative)
        target.parent.mkdir(parents=True, exist_ok=True)
        if valid(target, item):
            continue
        tmp = target.with_suffix(target.suffix + ".part")
        url = f"https://huggingface.co/{repo}/resolve/{revision}/{relative}"
        result = subprocess.run(["curl", "-fsSL", "--retry", "4", "--connect-timeout", "20",
                                 "-C", "-", "-o", str(tmp), url])
        if result.returncode == 33:
            subprocess.run(["curl", "-fsSL", "--retry", "3", "-o", str(tmp), url], check=True)
        else:
            result.check_returncode()
        if not valid(tmp, item):
            tmp.unlink()
            raise ValueError(f"Invalid download: {name}/{relative}")
        tmp.replace(target)
    manifest = {"repo": repo, "revision": revision, "license": meta["cardData"]["license"],
                "files": {x["rfilename"]: x["size"] for x in meta["siblings"] if not x["rfilename"].startswith(".")}}
    stage = folder / "verified.tmp"
    stage.write_text(json.dumps(manifest, indent=2))
    stage.replace(folder / "verified.json")
    print(name, revision, flush=True)


if __name__ == "__main__":
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(prepare, MODELS.values()))
