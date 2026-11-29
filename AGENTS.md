# Repository Guidelines

## 项目结构

- `phase1/` 包含基于 Python 3.12 的语音验证工具和浏览器页面。`models.py` 准备模型权重，`probe.py` 验证本地推理，`server.py` 通过回环地址提供 `index.html`。`browser_probe.py` 和 `check_audio.py` 提供补充验证，实测数据见 `phase1/results.md`。
- `openspec/specs/` 存放项目主规格。V2 的提案、设计、增量规格和验收记录归档于 `openspec/changes/archive/2026-11-29-local-voice-workbench-v2/`。V1 验收记录归档于 `openspec/changes/archive/2026-11-29-local-voice-workbench-v1/`。
- 模型权重、音频样本和生成的报告放在 Git 已忽略的 `.phase1/` 目录。验证时使用已获授权的录音。

## 本地开发

在仓库根目录运行以下命令：

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r phase1/requirements.txt
.venv/bin/python phase1/models.py
sh phase1/samples.sh
.venv/bin/python phase1/server.py
```

前两条命令创建虚拟环境并安装锁定版本的依赖，接下来两条准备模型和样本，最后一条启动验证服务。打开 `http://127.0.0.1:8765/` 查看模型就绪状态并试听已有样本。安装前提和离线复测方法见 `phase1/README.md`。

## 编码与验证

Python 使用四个空格缩进。函数和变量用 `snake_case`，常量用 `UPPER_CASE`。将模型准备与本地推理分开，验证服务保持绑定回环地址。

用 `.venv/bin/python phase1/probe.py <mode>` 运行相关验证，模式可选 `asr-small`、`asr-large`、`preset` 或 `clone`。在目标 Mac 上每次只运行一个推理验证进程。复测浏览器字幕延迟时，确认已安装 Google Chrome，再运行 `.venv/bin/python phase1/browser_probe.py`。

实现 OpenSpec 任务前，先阅读对应规格和设计，明确验收场景。将改动限定在本轮选定的任务内。

每完成一个功能就按对应验收场景自测，在任务旁记录实际执行的命令或操作、预期结果和实际结果。当前功能自测通过后才能开始下一个功能。同一任务包含多个功能时逐个执行，全部通过后再勾选任务。

自测失败时留在当前功能，修复后复测。遇到阻碍开发或验证的问题时，立即在当前对话提醒用户，并在任务旁记录卡点、影响和已尝试的处理方式。需要用户提供权限、材料或决定时，明确说明所需帮助。阻碍解除后先完成当前功能自测，再继续后续开发。

## 提交与拉取请求

提交标题简短，以动词开头。拉取请求应注明 OpenSpec 变更名和任务编号，概述行为变化，并列出执行过的验证命令及结果。界面有可见变化时附截图，有对应议题时附链接。

## V1 工作台

需要 Node.js 24 或更新版本。从仓库根目录运行 `npm ci`、`npm run build:api`、`npm run build:web`，再运行 `npm start`。打开 `http://127.0.0.1:8780/`。开发时也可单独运行 `npm run dev:web`，Vite 会将 API 请求转发至 8780。

默认使用 `.venv/bin/python` 和 `.phase1/models/Qwen3-ASR-1.7B-8bit`。可通过 `WORKBENCH_PYTHON`、`WORKBENCH_ASR_MODEL` 和 `WORKBENCH_DATA_DIR` 替换 Python、模型路径和用户数据目录。默认数据目录为当前用户的 `Library/Application Support/Local Voice Workbench`，同一个数据目录只供一个工作台实例使用。

当前导入支持 WAV、MP3 和 FLAC，单文件上限为 32 MB、15 分钟。

构建后用 `npm test` 和 `npm run check:imports` 做 API 与依赖检查。目标 Mac 准备 Chrome、模型和第一阶段样本后，运行 `node scripts/check-transcription-browser.mjs --queue` 检查真实推理、重启回听、排队与失败重试。增加 `--reference` 可同时验证模型作者公开的真人音频样本。

预设配音默认使用 `.phase1/models/Qwen3-TTS-12Hz-1.7B-CustomVoice-8bit`，通过 `WORKBENCH_TTS_MODEL` 指定已校验的替代路径。单次配音最多 1000 字。测试使用 `--record`、`--edit`、`--tts`、`--history` 可分别验证对应流程。

V1 离线软件验收使用下列命令。测试对 API 和推理进程只放行回环网络，并拦截 Chrome 测试页的外网请求。Chrome 用固定音频流验证浏览器录制路径，升级样本输出到 `.phase1/v1-acceptance-*`。实体麦克风另用目标 Mac 的 Chrome 完成录音、回听、转写和重启回放检查。

```sh
node scripts/check-transcription-browser.mjs --acceptance
```

## V2 工作台

实时转写默认使用 `.phase1/models/Qwen3-ASR-0.6B-8bit`。克隆配音默认使用 `.phase1/models/Qwen3-TTS-12Hz-1.7B-Base-8bit`。可通过 `WORKBENCH_LIVE_ASR_MODEL` 和 `WORKBENCH_CLONE_MODEL` 指定替代模型目录。

自测脚本的 `--live --tail` 验证实时停录和重启回放，`--live --short-phrases --priority` 验证调度，`--clone --remove` 验证克隆与原声移除。加 `--v2-acceptance` 时，从 `WORKBENCH_V1_SAMPLE` 指定的 V1 数据目录复制升级样本，对 API 和推理进程仅放行回环网络，并核对旧作品。未指定目录时读取 V1 归档任务记录中的本机样本路径。
