# 本地语音工作台 V1 实现教程

2026 年 11 月 29 日 · Mac Studio M1 Max（32 GB）

今天把本机语音工作台从需求讨论推进到 V1 验收。最终交付的流程是：在 Chrome 导入音频或录音，回听原声，转写并保存校对稿，再用 Vivian 或 Ryan 配音。重启后，原声、最新校对稿和历次配音仍可从历史打开。V1 已验收并归档，实时转写和命名克隆音色进入 V2 待办。

按下文可以复跑 V1，也可以把同样的开发流程用于 V2。终端命令从仓库根目录运行，带 `$openspec-…` 的示例发给 Codex。

## 1. 把需求写成可验收的场景

从实际用法开始讨论。首阶段在 Mac Studio 本机的浏览器中使用，浏览器负责采音，Mac 负责识别与合成。用户需要导入或录音转写、边听边校对、用文字生成配音，以及重开网站后找回作品。实时字幕、保存克隆音色和单独移除原声也进入最初的产品规划。把期望改写成操作和可观察结果，例如「保存校对稿并重启服务，在历史中打开同一条作品，应看到修改后的文字并能播放原声」。

当天先在已初始化的 OpenSpec 项目里创建 `local-voice-workbench`，写下提案、技术设计、五份能力规格和任务清单。随后围绕已有变更继续讨论架构，定案后更新同一组文档。下次遇到类似需求，可以先用 `$openspec-explore` 梳理场景。需要新建变更时用 `$openspec-propose`，已有变更需要吸收新决定时用 `$openspec-update-change`。确认实现范围和验收条件后，用 `$openspec-apply-change` 按任务推进。

| 去哪里看 | 内容 |
|---|---|
| `proposal.md` | 这次交付什么，为什么做 |
| `specs/<能力>/spec.md` | 用户操作及预期结果，例如失败后能否重试 |
| `design.md` | 模块如何协作，采用什么模型、协议和存储方案 |
| `tasks.md` | 实施顺序、当前进度、逐项自测和卡点 |
| `doc/architecture.md` | 跨版本的模块边界、数据流和迁移设计 |

## 2. 先用目标 Mac 跑通模型

先在独立的 `phase1/` 验证模型下载、离线推理和浏览器回环访问。准备 Apple Silicon Mac、`uv` 和 Google Chrome。首次安装依赖和下载权重需要联网，准备四个实验模型及运行环境约需 15 GB 磁盘空间。

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r phase1/requirements.txt
.venv/bin/python phase1/models.py
sh phase1/samples.sh
.venv/bin/python phase1/server.py
```

打开 `http://127.0.0.1:8765/` 检查权重状态。用 `.venv/bin/python phase1/probe.py` 分别运行 `asr-small`、`asr-large`、`preset`、`clone`，每次运行一个推理验证进程。用 `.venv/bin/python phase1/browser_probe.py` 在模型预热后复测首段字幕显示耗时，计时包含两秒输入窗口。参考音频使用已获授权的录音。

当天的浏览器首段单次实测为 0.6B 的 2.17 秒和 1.7B 的 2.26 秒，均包含两秒输入窗口。连续回放用的是干净的合成音频和已知句界，真实麦克风与自动断句纳入 V2 产品验收。选型确定为 V1 录后转写用 Qwen3-ASR 1.7B 8-bit，预设配音用 Qwen3-TTS 1.7B CustomVoice 8-bit。V2 实时路径选 0.6B 8-bit，克隆选 Qwen3-TTS 1.7B Base 8-bit。各模型的版本、延迟和峰值内存见 [第一阶段实测](../phase1/results.md)，命令及样本说明见 [本机模型验证](../phase1/README.md)。

## 3. 定架构、划版本、写自测规则

正式应用采用独立构建的 React + TypeScript + Vite 前端、Fastify + TypeScript API 和私有 Python 推理进程。前端通过 API 提交录音和查询任务。API 组织转写、音色、配音、作品和任务，SQLite 保存索引和文稿，原声与生成音频存入本机应用数据目录。Python 从本地权重加载模型，通过 MLX / Metal 推理。验证页继续用于模型复测，正式工作台使用 `http://127.0.0.1:8780/`。 [架构与版本矩阵](architecture.md)

| 版本 | 完整用户流程 |
|---|---|
| V1 | 导入或录音 → 录后转写 → 校对保存 → 预设配音 → 重启后回听 |
| V2 | 保留 V1 作品，加入转写模式切换、实时字幕与停录尾句、命名克隆音色、实时优先调度和单独移除原声 |

把执行规则写进根目录 `AGENTS.md`。每次开始前读取对应规格和设计，只做本轮指定任务。每完成一个功能就在任务旁记录**实际命令或操作、预期、实际结果**。通过后再进入下一项，同一任务里的功能全部通过后勾选。遇到卡点就记录影响和已尝试的处理，在当前对话说明需要的帮助。`openspec/config.yaml` 当天保留生效的 `schema: spec-driven`，项目执行规则由 `AGENTS.md` 和任务清单承接。 [项目开发规则](../AGENTS.md) · [OpenSpec 配置](../openspec/config.yaml)

当时已有变更覆盖 V1/V2，确认范围后复用同一份规划，先执行 2.1–2.5。可以这样给 Codex 下达同类任务：

> `$openspec-apply-change <当前变更名>` 本轮只执行指定任务编号。先读规格、设计和 `AGENTS.md`。每个功能按对应场景自测，在 `tasks.md` 写下操作、预期和实际结果。当前功能通过后再做下一项。遇到阻碍先记录并告诉我。复工时从第一个未完成且依赖已满足的任务继续。

## 4. 先做文件转写，再完成录音和配音

装好 Node.js 24 或更新版本，完成前一节的 Python 环境和模型准备。在仓库根目录构建并运行基础检查。`npm test` 使用构建后的 API，先执行 `build:api`。

```sh
npm ci
npm run build:api
npm run build:web
npm test
npm run check:imports
```

按下面顺序阅读实现。看到一个行为能从界面走到真实推理，再扩展下一个行为。

| 任务 | 实现和验收 |
|---|---|
| 2.1 工程骨架 | 划分前端、API、共享契约和 Python 推理入口。前后端分别构建，模拟适配器验证成功与不可用状态，检查跨层导入。 |
| 2.2–2.3 存储与恢复 | 把导入音频存为工作台自己的副本，按稳定 ID 读取。测试写入中断后重启、重复请求复用任务、运行中任务可重试。 |
| 2.4 文件转写 | 通过 React 导入音频，API 创建任务，Python 返回文本，作品写入 SQLite。重启后从历史打开同一份文稿并播放原声。 |
| 2.5 串行队列 | 连续提交两段录音，确认一个运行、一个等待。模拟缺少模型，恢复后从原记录重试，检查未产生重复任务。 |
| 3.1–3.2 浏览器录音和校对 | 录音完成后先回听，再发起转写。拒绝麦克风权限时仍可导入文件。修改并保存文稿后，重启确认文字和原声仍可用。 |
| 3.3–3.4 预设配音及历史 | 试听 Vivian 和 Ryan，用新文本或校对稿配音。模拟合成失败并重试。用不同文字和音色生成两版，重启后逐一核对文本、音色和可播放音频。 |

代码可以沿这条路径阅读：[录音和转写界面](../apps/web/src/Transcription.tsx) → [API 路由](../apps/api/src/bootstrap/transcription-routes.ts) → [转写用例](../apps/api/src/modules/transcription/application/transcribe.ts) → [Python 推理入口](../workers/inference/worker.py)。另可查看 [串行队列](../apps/api/src/modules/jobs/application/serial-queue.ts)、[本地存储](../apps/api/src/modules/works/adapters/local-storage.ts)和 [配音用例](../apps/api/src/modules/synthesis/application/synthesis.ts)。

前后端构建完成、Chrome 和 `.phase1/audio/` 测试样本就绪后，可以逐条复跑当天的浏览器回归。沙盒内曾无法使用 Metal，真实推理最后在有 Metal 权限的目标 Mac 环境中验证通过。每条脚本自行启动验收服务。

```sh
node scripts/check-transcription-browser.mjs --queue --reference
node scripts/check-transcription-browser.mjs --record
node scripts/check-transcription-browser.mjs --edit
node scripts/check-transcription-browser.mjs --edit --tts
node scripts/check-transcription-browser.mjs --history
```

也可以运行 `npm start` 手动体验。打开 `http://127.0.0.1:8780/`，选择不超过 32 MB、15 分钟的 WAV、MP3 或 FLAC 文件，或使用 **开始录音 → 停止录音 → 转写录音**。保存一处明显的文字改动，试听两种预设，生成配音，再从历史回听。单次配音最多 1000 字。 [启动与配置](../README.md)

## 5. 完成离线验收与实体麦克风补验

**软件验收。** 当天运行以下命令，测试对 API 和推理仅放行回环网络，并检查 Chrome 页面没有请求外部资源。脚本分别走文件导入和固定音频流录制，检查转写、校对、两种预设配音及重启回放。验收通过后，脚本把数据目录和截图写入 `.phase1/v1-acceptance-*`。当天留下的样本目录是 `.phase1/v1-acceptance-jgJP8s/`，其中的 `data/` 用于 V2 升级验收。

```sh
WORKBENCH_TEST_PORT=18783 node scripts/check-transcription-browser.mjs --acceptance
```

**实体麦克风。** 软件验收先通过，3.5 保持未勾选，等待实体设备补验。当天接入 AirPods Max 后，用 `system_profiler SPAudioDataType -json` 确认默认输入。可用仓库内的独立数据目录启动手动验收服务，在 macOS 声音输入设置中确认说话时电平变化，并在 Chrome 允许麦克风权限。

```sh
WORKBENCH_DATA_DIR="$PWD/.phase1/physical-mic-check" npm start
```

录制一句含有专有名词或数字的测试语，停录后先回听，再转写。按 `Ctrl+C` 停止服务，用同一个数据目录重新启动，在历史中打开原作品核对文字和播放进度。当天用户用 AirPods Max 完成了录音和转写，重启后核对了同一份文稿及 4.56 秒原声，接口返回的 WAV 与保存副本逐字节一致，随后勾选 3.5。 [V1 逐项验收记录](../openspec/changes/archive/2026-11-29-local-voice-workbench-v1/tasks.md)

## 6. 提交 V1，再拆分和归档 OpenSpec

当天先补中文 README 和 `.gitignore`，检查待提交内容。首次提交 `c27e7b7`（`Prepare local voice workbench repository`）推送到 GitHub 的 `main`。模型、样本、SQLite 和生成音频保留在本机。复核提交可用 `git show --stat c27e7b7`，检查待提交文件可用 `git status --short` 和 `git diff --cached --stat`。

推送后，原来的 `local-voice-workbench` 同时含 14 项完成任务与 6 项 V2 待办。当天先将 V1 和 V2 拆开，保留 V1 验收原文和 V2 任务编号。随后将 V1 已交付的 `local-runtime`、`speech-transcription`、`speech-synthesis`、`voice-library`、`work-history` 五项能力写入 `openspec/specs/`。主规格与两份变更都通过严格校验后，当天执行 `openspec archive local-voice-workbench-v1 --skip-specs --yes`。其中 `--skip-specs` 适用于主规格已经同步并校验的情况。归档之后更新 README、架构文档和 `AGENTS.md` 的引用。

在当前仓库中可以这样核对结果：

```sh
openspec list --json
openspec validate --all --strict
git diff --check
```

应看到活跃变更 `local-voice-workbench-v2` 为 **0/6**，严格校验通过五份主规格和 V2 变更。V1 的 **14/14** 及其验收依据保存在归档任务清单。首次提交已推送，本次拆分和归档在当天仍是本地改动。 [V1 归档](../openspec/changes/archive/2026-11-29-local-voice-workbench-v1/tasks.md) · [V2 任务记录](../openspec/changes/archive/2026-11-29-local-voice-workbench-v2/tasks.md)

## 7. 从今天的交付接着做 V2

从 V2 的 **4.1** 开始，先确认模式选择、实时会话和真实麦克风的验收条件。用下面的指令限定下一轮范围：

> `$openspec-apply-change local-voice-workbench-v2` 本轮只执行 4.1。先读 V2 设计和转写规格，按场景检查停录前出字、临时段修订、定稿稳定，以及中断后重传不产生重复段。把实际验证写到 4.1，通过后再勾选。

到 4.6 升级验收时，复制 V1 验收留下的 `data/`，用 `WORKBENCH_DATA_DIR` 指向副本。先核对 V1 的原声、最新校对稿和各版配音，再检查旧稿能否选择已命名的克隆音色。 [V2 设计及迁移计划](../openspec/changes/archive/2026-11-29-local-voice-workbench-v2/design.md)
