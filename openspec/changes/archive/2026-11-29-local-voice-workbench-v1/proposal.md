# 本地语音工作台 V1

## Why

用户希望在自己的 Mac Studio 上把录音整理成文字，也能让预设音色朗读新文稿。将原声、编辑稿和历次配音保存在本机，便于日后回听、修订和复用。

## What Changes

- V1 在本机交付文件与录后转写、原声回听、文稿校对、预设音色试听和配音，保存原声、文稿及每次配音版本。
- V1 在部署机器的浏览器验收。同一 Wi-Fi 访问和服务器部署作为后续部署事项。

## Capabilities

### New Capabilities

- `local-runtime`：本机浏览器访问与离线推理。
- `speech-transcription`：文件与录后转写，生成可编辑文稿。
- `voice-library`：可试听和选择的预设音色。
- `speech-synthesis`：从文本生成配音并试听。
- `work-history`：保存并重新打开原声、文稿与配音版本。

### Modified Capabilities

## Impact

新增独立构建的 React + TypeScript 前端、遵循 Clean Architecture 的 Node.js + TypeScript 模块化 API、私有 Python 推理进程及本地存储。通过推理、仓储与媒体接口支持后续服务器部署，详见[完整项目架构](../../../../doc/architecture.md)。目标硬件为 M1 Max、32 GB 统一内存；模型准备和实际运行分别验收。
