"""Private inference process. Standard output carries a single JSON response."""
import argparse
import base64
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import sys


def transcribe(model_path, media_path):
    if not (model_path / "verified.json").is_file():
        return {"ok": False, "error": "缺少本地 Qwen3-ASR 1.7B 权重，请先准备模型。"}

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from miniaudio import DecodeError
    from mlx_audio.stt import load
    from mlx_audio.utils import load_audio

    try:
        audio = load_audio(str(media_path), sample_rate=16000, duration=901)
    except (OSError, ValueError, RuntimeError, DecodeError):
        return {"ok": False, "error": "无法解码这段音频，请重新选择有效文件。"}
    if audio.size == 0 or audio.size > 900 * 16000:
        return {"ok": False, "error": "请选择时长大于零且不超过 15 分钟的音频。"}
    model = load(str(model_path))
    text = model.generate(audio, language="Chinese", chunk_duration=30).text.strip()
    if not text:
        return {"ok": False, "error": "没有识别到文字，请确认录音中有清晰语音。"}
    return {"ok": True, "text": text}


def synthesize(model_path, output_path):
    request = json.load(sys.stdin)
    if not (model_path / "verified.json").is_file():
        kind = "克隆音色" if request.get("reference") else "预设音色"
        return {"ok": False, "error": f"缺少本地 Qwen3-TTS {kind}权重，请先准备模型。"}
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    import numpy as np
    from mlx_audio.audio_io import write
    from mlx_audio.tts.utils import load_model

    model = load_model(str(model_path))
    reference = request.get("reference")
    options = {"voice": request["voice"]}
    if reference:
        from mlx_audio.utils import load_audio
        try:
            audio = load_audio(reference["path"], sample_rate=model.sample_rate, duration=31)
        except (OSError, ValueError, RuntimeError):
            return {"ok": False, "error": "无法读取参考音频，请选择有效的录音。"}
        samples = np.asarray(audio)
        if not samples.size or samples.size > model.sample_rate * 30 or np.max(np.abs(samples)) < 0.001:
            return {"ok": False, "error": "请选择不超过 30 秒且包含清晰人声的参考录音。"}
        options = {"ref_audio": audio, "ref_text": reference["text"]}
    chunks = list(model.generate(text=request["text"], lang_code="chinese", **options))
    if not chunks:
        return {"ok": False, "error": "未生成音频，请修改文字后重试。"}
    audio = np.concatenate([np.asarray(chunk.audio).reshape(-1) for chunk in chunks])
    if not audio.size or not np.isfinite(audio).all() or np.max(np.abs(audio)) < 0.001:
        return {"ok": False, "error": "生成的音频无法播放，请修改文字后重试。"}
    write(output_path, audio, chunks[0].sample_rate)
    return {"ok": True}


def live(model_path):
    def send(result):
        print(json.dumps({"version": 1, **result}, ensure_ascii=False), flush=True)

    if not (model_path / "verified.json").is_file():
        send({"ok": False, "error": "缺少本地 Qwen3-ASR 0.6B 权重，请先准备模型。"})
        return
    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    with redirect_stdout(sys.stderr):
        import numpy as np
        from mlx_audio.stt import load

        model = load(str(model_path))
    for line in sys.stdin:
        audio = np.frombuffer(base64.b64decode(line), dtype="<i2").astype(np.float32) / 32768
        with redirect_stdout(sys.stderr):
            text = model.generate(audio, language="Chinese", max_tokens=256).text.strip()
        send({"ok": True, "text": text})


def main():
    parser = argparse.ArgumentParser()
    operations = parser.add_subparsers(dest="operation", required=True)
    operations.add_parser("ping")
    command = operations.add_parser("transcribe")
    command.add_argument("model", type=Path)
    command.add_argument("audio", type=Path)
    command = operations.add_parser("synthesize")
    command.add_argument("model", type=Path)
    command.add_argument("output", type=Path)
    command = operations.add_parser("live")
    command.add_argument("model", type=Path)
    args = parser.parse_args()
    if args.operation == "live":
        live(args.model)
        return
    with redirect_stdout(sys.stderr):
        if args.operation == "ping":
            result = {"ok": True}
        elif args.operation == "transcribe":
            result = transcribe(args.model, args.audio)
        else:
            result = synthesize(args.model, args.output)
    print(json.dumps({"version": 1, **result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
