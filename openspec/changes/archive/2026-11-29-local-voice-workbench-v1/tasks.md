# V1 实施任务

V1 执行[项目自测规则](../../../../AGENTS.md)。每个功能按对应场景自测，在任务旁记录操作与结果，通过后才进入下一项。遇到阻碍立即在当前对话提醒用户。

## 1. 已完成的技术验证（V1、V2 共用）

- [x] 1.1 建立回环地址同源服务并打包前端资源。检查监听地址，用本机浏览器打开页面，验证局域网地址不能连接。
- [x] 1.2 建立模型准备、版本记录和就绪检查，记录可复现的安装与启动方式。用缺失权重及已就绪两种环境验证错误提示和离线加载。
- [x] 1.3 在 M1 Max 上用同一批有权使用的中文录音比较文件及实时识别候选，记录首字延迟、持续滞后、识别错误和峰值内存；选出连续录音时能持续出字且不累积延迟的路径。
- [x] 1.4 分别试运行预设和克隆后端，登记权重及许可；离线试听两个不同预设，并用授权参考录音朗读一段新文本。

## 2. V1 工程边界与本地持久化

- [x] 2.1 建立独立构建的 React 前端、TypeScript API 和私有 Python 推理入口，定义共享协议和模块公开入口。验证独立构建、模拟适配器用例、协议样例及跨层导入检查。
  - 自测：分别运行 `npm run build:api`、`npm run build:web`，均生成产物。`npm test` 通过 2 项，模拟适配器返回预期的 200/503，Python 返回版本 1。`npm run check:imports` 通过。390 像素 Chrome 验证同源页面显示服务连通和不可用两种状态，严格界面审计零问题。
- [x] 2.2 建立用户数据目录、SQLite 索引与独立媒体资源，验证服务重启后可读，导入文件有独立副本。
  - 自测：`npm run build:api`、`npm run check:imports` 和 `npm test` 通过。关闭并重新打开 SQLite 存储前删除源文件，重启后按原 ID 读取媒体，元数据与四个字节均完全一致。
- [x] 2.3 实现临时文件提交、请求去重与中断恢复，用重复请求及写入途中中断验证不会留下可见的空作品。
  - 自测：`npm run build:api`、`npm run check:imports` 和 `npm test` 通过。相同请求复用同一任务，变更内容会冲突。复现暂存、文件已移入但事务未提交、推理运行中三种中断状态，重启后只保留有效媒体，运行中任务标为可重试失败，无空文稿。
- [x] 2.4 打通 React 文件导入、API 任务、Python 识别和 SQLite 保存，用真实录音验证浏览器可重新打开文字与原声。
  - 自测：`npm run build:api`、`npm run build:web`、`npm test`、导入边界和严格界面审计均通过。沙盒内 Metal 不可用，改用沙盒外的 Mac 真机执行 `node scripts/check-transcription-browser.mjs`。Chrome 导入第一阶段的中文朗读 WAV，经 1.7B 真实模型识别；重启服务后从历史重新打开，尾句正确，原声音频播放进度前进。另用 `--reference` 导入模型作者公开的真人录音，重启后核对转写文本并成功回放。

- [x] 2.5 为重型任务实现串行队列，连续提交两个请求，确认界面显示等待、运行和完成状态，失败可重试。
  - 自测：`npm test` 共 5 项通过。Chrome 真机运行 `node scripts/check-transcription-browser.mjs --queue --reference`，连续提交两个转写请求，观察到一个运行、一个等待，随后均完成。用缺模型复现失败，恢复模型后从原记录重试成功，未产生重复记录。

## 3. V1 录后转写、预设配音与作品历史

- [x] 3.1 接入麦克风录音、录后回听和转写，验证损坏文件可重新选择，麦克风权限被拒时仍可导入文件。
  - 自测：前后端构建、`npm test`、导入边界和严格界面审计通过。`node scripts/check-transcription-browser.mjs --record` 通过，Chrome 以受控麦克风设备采集中文语音，先回听再调用真机模型；重新打开页面验证拒绝权限、损坏 WAV 提示、仍可导入有效文件并转写。
- [x] 3.2 接入文稿编辑与保存，重新打开作品核对原声与最新校对文字。
  - 自测：`npm run build:api`、`npm run build:web`、`npm test` 和导入边界通过。`node scripts/check-transcription-browser.mjs --edit` 通过，Chrome 修改、保存并重启后，重新打开记录核对最新校对文字，原声播放进度正常。
- [x] 3.3 提供 Vivian、Ryan 试听和选择。从新文本与校对稿生成配音，验证失败保留输入和选择，成功后可播放。
  - 自测：前后端构建、`npm test`、依赖检查和严格界面审计通过。`node scripts/check-transcription-browser.mjs --edit --tts` 通过。两种预设均可试听；新文本和校对稿均经真实 TTS 合成并播放。模拟移除模型时页面保留文字和 Ryan 选择，恢复模型后原任务重试成功。
- [x] 3.4 保存每次成功配音的音频、文本和音色快照。修改文稿再次生成，重启后核对两个版本。
  - 自测：`npm test` 共 6 项通过，覆盖快照、请求去重、重启和试听清理。`node scripts/check-transcription-browser.mjs --history` 通过，Chrome 修改同一文稿后分别生成 Vivian、Ryan 配音，重启仍能看到两份各自的文字与音色，两个音频都能分别播放。
- [x] 3.5 V1 验收。在仅准备 V1 模型的目标 Mac 上断网启动，用文件与麦克风分别完成转写、编辑和两种预设配音；重启后重开原声、校对稿和配音，留存升级样本。
  - 软件验收：`WORKBENCH_TEST_PORT=18783 node scripts/check-transcription-browser.mjs --acceptance` 通过。API 和推理仅能访问回环地址，Chrome 页面未请求外部资源。文件和固定音频流均完成录入、转写及校对，两种预设的配音和原声在重启后均可回放。升级样本和截图保存于 `.phase1/v1-acceptance-jgJP8s/`。
  - 实体麦克风补验：`system_profiler SPAudioDataType -json` 确认 AirPods Max 为默认输入，用户用工作台录音并确认转写完成。重新启动验收服务后，在独立 Chrome 会话打开同一条历史，核对文稿与接口返回一致，原声音频时长 4.56 秒且播放进度前进。接口返回的 WAV 与已保存副本逐字节一致。
