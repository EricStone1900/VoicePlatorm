"""Check rendered content and compare the reference to each output locally."""
import json
import os

os.environ["HF_HUB_OFFLINE"] = "1"

import numpy as np
from mlx_audio.stt import load
from mlx_audio.tts.utils import load_model
from mlx_audio.utils import load_audio
from models import MODELS, ROOT


def main():
    names = ["vivian", "ryan", "clone"]
    recognizer = load(str(ROOT / "models" / MODELS["asr-large"]))
    transcripts = {
        name: recognizer.generate(str(ROOT / "audio" / f"{name}.wav"), language="Chinese").text
        for name in names
    }
    del recognizer
    cloner = load_model(str(ROOT / "models" / MODELS["clone"]))
    embeddings = {}
    for name in ["reference", *names]:
        wave = load_audio(str(ROOT / "audio" / f"{name}.wav"), sample_rate=24000)
        vector = np.asarray(cloner.extract_speaker_embedding(wave), dtype=float).ravel()
        embeddings[name] = vector / np.linalg.norm(vector)
    scores = {name: float(embeddings["reference"] @ embeddings[name]) for name in names}
    report = {"transcripts": transcripts, "reference_cosine": scores}
    (ROOT / "audio-check.json").write_text(json.dumps(report, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
