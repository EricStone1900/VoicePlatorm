# 本地语音工作台 V2

## Why

用户希望在讲话时看到逐步更新的字幕，并能保存经授权的克隆音色供后续配音使用。V2 在 V1 的本地作品库基础上提供这些操作。

## What Changes

- 增加实时转写会话、临时字幕、分段定稿和停录尾段处理。
- 提供克隆音色试听、命名和复用，实时会话优先获得推理资源。
- 支持单独移除工作台原声，并可从已有 V1 数据目录升级。

## Capabilities

### New Capabilities

### Modified Capabilities

- `local-runtime` 扩展离线场景和推理调度。
- `speech-transcription` 增加模式选择和实时转写。
- `voice-library` 增加克隆音色试听和保存。
- `speech-synthesis` 增加使用已命名音色配音的场景。
- `work-history` 增加实时作品保存、原声移除和升级兼容。

## Impact

涉及浏览器录音、实时会话 API、私有推理进程和 SQLite 数据迁移。V2 继续在部署机器的浏览器验收。
