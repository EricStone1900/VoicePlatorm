"""Offline phase-one ASR and TTS experiments, one model per process."""
import argparse
import json
import os
from pathlib import Path
import re
import resource
import time

os.environ["HF_HUB_OFFLINE"] = "1"
os.environ["TRANSFORMERS_OFFLINE"] = "1"

import mlx.core as mx
import numpy as np
from scipy.io import wavfile
from models import MODELS, ROOT

SENTENCES = [
    ("sample", "请打开语音工作台。今天下午三点，我们在上海见面。最后的数字是七二九。"),
    ("mixed", "会议记录保存在 Mac 上。请在十点半打开 OpenSpec，核对今天的任务。"),
    ("names", "李明和王芳已经到达杭州东站。请稍等，下一班车将在五分钟后出发。"),
]
MESSAGE = "你好，这段配音是在本机生成的。我们明天上午十点见。"
# Paired transcript from QwenLM/Qwen3-TTS's public Voice Clone example.
REFERENCE = "Okay. Yeah. I resent you. I love you. I respect you. But you know what? You blew it! And thanks to you."


def normalize(text):
    return "".join(re.findall(r"[\w]", text.casefold())).replace("729", "七二九").replace("10", "十").replace("3", "三").replace("5", "五")


def distance(a, b):
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        new = [i]
        for j, y in enumerate(b, 1):
            new.append(min(new[-1] + 1, row[j] + 1, row[j-1] + (x != y)))
        row = new
    return row[-1]


def asr(path, duration):
    from mlx_audio.stt import load
    model = load(str(path))
    clips = []
    files = []
    for key, expected in SENTENCES:
        sr, audio = wavfile.read(ROOT / "audio" / (key + ".wav"))
        assert sr == 16000 and audio.ndim == 1 and audio.dtype == np.int16
        active = np.flatnonzero(np.abs(audio.astype(float)) > 64)
        audio = audio[active[0]:active[-1]+1].astype(np.float32) / 32768
        clips.append(audio)
        start = time.monotonic()
        actual = model.generate(audio, language="Chinese", max_tokens=160).text
        ref = normalize(expected)
        files.append(dict(expected=expected, actual=actual, seconds=time.monotonic()-start,
                          errors=distance(ref, normalize(actual)), characters=len(ref)))
    # Replay a prefix every two seconds; the last event closes a known utterance.
    # The benchmark tests the recognizer with known boundaries, not browser transport or VAD.
    first = None
    events = []
    elapsed_audio = 0
    start = time.monotonic()
    while elapsed_audio < duration or len(events) % len(clips) != 1:
        idx = len(events) % len(clips)
        audio = clips[idx]
        ends = list(range(32000, len(audio)-4000, 32000)) + [len(audio)]
        for end in ends:
            arrival = elapsed_audio + end / 16000
            time.sleep(max(0, start + arrival - time.monotonic()))
            actual = model.generate(audio[:end], language="Chinese", max_tokens=160).text
            output_at = time.monotonic() - start
            if actual.strip() and first is None:
                first = output_at
        events.append(dict(source=SENTENCES[idx][0], end_seconds=arrival,
                           lag_seconds=output_at-arrival, text=actual))
        elapsed_audio = arrival + 0.35
    return dict(file_tests=files, first_text_seconds=first, events=events,
                replay_audio_seconds=arrival, final_text=events[-1]["text"])


def tts(key, path):
    from mlx_audio.tts.utils import load_model
    from mlx_audio.audio_io import write
    model = load_model(str(path))
    samples = {}
    for voice in (["Vivian", "Ryan"] if key == "preset" else ["clone"]):
        args = dict(voice=voice) if key == "preset" else dict(ref_audio=str(ROOT / "audio/reference.wav"), ref_text=REFERENCE)
        start = time.monotonic()
        chunks = list(model.generate(text=MESSAGE, lang_code="chinese", **args))
        wave = np.concatenate([np.asarray(chunk.audio).reshape(-1) for chunk in chunks])
        sr = chunks[0].sample_rate
        if not np.isfinite(wave).all() or len(wave) < sr or np.max(np.abs(wave)) < 0.001:
            raise ValueError("Empty or invalid generated speech")
        write(ROOT / "audio" / (voice.lower()+".wav"), wave, sr)
        samples[voice] = dict(duration=len(wave)/sr, seconds=time.monotonic()-start, text=MESSAGE)
    return dict(samples=samples)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("model", choices=MODELS)
    parser.add_argument("--seconds", type=int, default=180)
    args = parser.parse_args()
    path = ROOT / "models" / MODELS[args.model]
    manifest = json.loads((path / "verified.json").read_text())
    result = asr(path, args.seconds) if args.model.startswith("asr") else tts(args.model, path)
    result.update(revision=manifest["revision"], peak_mlx_gib=mx.get_peak_memory()/2**30,
                  peak_rss_gib=resource.getrusage(resource.RUSAGE_SELF).ru_maxrss/2**30)
    tmp = ROOT / (args.model+".json.tmp")
    tmp.write_text(json.dumps(result, ensure_ascii=False, indent=2))
    tmp.replace(ROOT / (args.model+".json"))
