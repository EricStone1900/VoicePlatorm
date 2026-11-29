"""Private inference process. Standard output carries a single JSON response."""
import argparse
import base64
from contextlib import redirect_stdout
import json
import os
from pathlib import Path
import re
import sys


def load_reference(path, sample_rate):
    import numpy as np
    from miniaudio import DecodeError
    from mlx_audio.utils import load_audio

    try:
        audio = load_audio(str(path), sample_rate=sample_rate, duration=31)
    except (OSError, ValueError, RuntimeError, DecodeError) as error:
        raise ValueError("无法读取参考音频，请选择有效的录音。") from error
    samples = np.asarray(audio)
    if not samples.size:
        raise ValueError("参考录音为空。")
    if samples.size > sample_rate * 30:
        raise ValueError("参考录音不能超过 30 秒。")
    if not np.isfinite(samples).all() or np.max(np.abs(samples)) < 0.001:
        raise ValueError("没有识别到清晰语音，请重新录制。")
    return audio


def transcribe(model_path, media_path, reference=False):
    if not (model_path / "verified.json").is_file():
        return {"ok": False, "error": "缺少本地 Qwen3-ASR 1.7B 权重，请先准备模型。"}

    os.environ["HF_HUB_OFFLINE"] = "1"
    os.environ["TRANSFORMERS_OFFLINE"] = "1"
    from miniaudio import DecodeError
    from mlx_audio.stt import load
    from mlx_audio.utils import load_audio

    if reference:
        try:
            audio = load_reference(media_path, 16000)
        except ValueError as error:
            return {"ok": False, "error": str(error)}
    else:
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


def generate_clone(model, text, audio, transcript):
    # Short sentences should not fall through to the checkpoint's 8,192-frame limit.
    token_limit = max(150, min(8192, 10 * len(text)))
    options = {"text": text, "lang_code": "chinese", "ref_audio": audio, "max_tokens": token_limit}
    # Mixed Mandarin and English reference text can make ICL repeat the reference
    # instead of following the target. The speaker encoder still uses the recording.
    mixed_reference = re.search(r"[\u3400-\u9fff]", transcript) and re.search(r"[A-Za-z]", transcript)
    if not mixed_reference:
        chunks = list(model.generate(ref_text=transcript, **options))
        if chunks and all(chunk.token_count < token_limit for chunk in chunks):
            return chunks

    chunks = list(model.generate(temperature=0.7, top_p=0.9, **options))
    if any(chunk.token_count >= token_limit for chunk in chunks):
        raise ValueError("克隆配音未能正常结束，请换用更清晰的参考录音后重试。")
    return chunks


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

    reference = request.get("reference")
    if reference:
        try:
            audio = load_reference(reference["path"], 24000)
        except ValueError as error:
            return {"ok": False, "error": str(error)}
    model = load_model(str(model_path))
    if reference:
        try:
            chunks = generate_clone(model, request["text"], audio, reference["text"])
        except ValueError as error:
            return {"ok": False, "error": str(error)}
    else:
        chunks = list(model.generate(text=request["text"], lang_code="chinese", voice=request["voice"]))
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
    for operation in ("transcribe", "transcribe-reference"):
        command = operations.add_parser(operation)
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
        elif args.operation in ("transcribe", "transcribe-reference"):
            result = transcribe(args.model, args.audio, reference=args.operation == "transcribe-reference")
        else:
            result = synthesize(args.model, args.output)
    print(json.dumps({"version": 1, **result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
