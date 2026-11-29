# 本地语音工作台

在 Mac Studio 上运行的本地语音工作台。浏览器负责录音和操作界面，TypeScript 服务管理任务与作品，独立的 Python 进程调用本机 MLX 模型。

当前交付 **V1 录后转写与预设配音**。V2 规划加入实时转写和命名保存的克隆音色。

## V1 功能

- 导入 WAV、MP3 或 FLAC，或用浏览器录音后回听并转写
- 编辑并保存转写稿，重启服务后可继续查看
- 使用 Vivian、Ryan 预设音色试听或合成配音
- 保存原声、校对稿及每次成功配音
- 在本机串行处理推理任务，失败后可重试

目前单段音频限制为 32 MB、15 分钟，单次配音最多 1000 字。

## 技术组成

- 前端：React、TypeScript、Vite
- API：Node.js、TypeScript、Fastify
- 本地推理：Python、MLX Audio、Apple Metal
- 元数据：SQLite
- 媒体：本机应用数据目录

完整技术边界和 V1/V2 规划见 [doc/architecture.md](doc/architecture.md)，逐项进度和自测记录见 [OpenSpec 任务](openspec/changes/local-voice-workbench/tasks.md)。

## 环境要求

V1 的模型推理依赖 Apple Silicon Mac、macOS、Metal 和 Node.js 24 或更新版本。Python 依赖已在 phase1/requirements.txt 锁定。首次下载模型需要网络。实际运行和离线使用前，须先准备本地模型权重。

## 安装与启动

在项目根目录运行：

    npm ci
    uv venv --python 3.12 .venv
    uv pip install --python .venv/bin/python -r phase1/requirements.txt
    .venv/bin/python phase1/models.py
    npm run build:api
    npm run build:web
    npm start

准备完成后，在浏览器打开 http://127.0.0.1:8780/。录音时允许浏览器使用麦克风。服务默认只绑定回环地址，同一网络中的其他设备无法直接访问。

V1 使用 Qwen3-ASR 1.7B 8-bit 和 Qwen3-TTS CustomVoice 1.7B 8-bit，提供 Vivian 和 Ryan 预设音色。可通过以下环境变量覆盖默认配置：

- WORKBENCH_PYTHON 指定 Python 执行文件
- WORKBENCH_ASR_MODEL 指定 ASR 模型目录
- WORKBENCH_TTS_MODEL 指定 TTS 模型目录
- WORKBENCH_DATA_DIR 指定作品、数据库与媒体的存储目录
- WORKBENCH_PORT 指定 API 端口，默认为 8780

默认作品目录位于 macOS 的 ~/Library/Application Support/Local Voice Workbench。首次运行前请为模型预留足够磁盘空间。

## 开发与验证

    npm run dev:web
    npm run build:api
    npm run build:web
    npm test
    npm run check:imports

Vite 开发服务器运行于本机回环地址，并将 /api 请求转发到本地 API。模型验证和浏览器自测说明见 AGENTS.md 与 phase1/README.md。

## 隐私与模型许可

录音、转写稿、合成音频、模型和 SQLite 数据保存在本机。Git 忽略规则排除本地模型、音频、数据库、缓存和环境配置，请勿将私有数据提交到代码仓库。

本项目使用 Qwen3 模型。下载和使用前请查看对应模型卡、依赖及许可条款，并确保参考音频已获授权。

## 许可证

当前仓库尚未声明项目许可证。仓库所有者添加许可证文件前，请勿假定项目源代码已按特定开源许可证授权。
