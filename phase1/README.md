# 本机语音验证

在项目根目录执行以下命令。模型准备和安装依赖需要联网。运行时使用下载后的本地路径。首次运行前为四个模型及运行环境预留约 15 GB 磁盘空间。

```sh
uv venv --python 3.12 .venv
uv pip install --python .venv/bin/python -r phase1/requirements.txt
.venv/bin/python phase1/models.py
sh phase1/samples.sh
.venv/bin/python phase1/server.py
```

访问 http://127.0.0.1:8765/ 查看模型状态并试听已生成的样本。停止服务使用 Ctrl+C。服务仅提供固定的页面、验证记录和四个音频文件。权重、测试音频和运行输出位于项目的 `.phase1/`，排除在 Git 跟踪之外。

## 在目标机上复测

在另一个终端从项目根目录依次运行，每次只占用一个推理进程。在 macOS 上可用系统自带的 sandbox-exec 限制推理进程联网，例如在每条命令前加上 `sandbox-exec -p '(version 1)(allow default)(deny network*)'`。

```sh
.venv/bin/python phase1/probe.py asr-small
.venv/bin/python phase1/probe.py asr-large
.venv/bin/python phase1/probe.py preset
.venv/bin/python phase1/probe.py clone
```

转写分别运行三条单文件测试，然后按真实语速循环播放同样三条素材至少三分钟，在数字句结束时停止。每两秒对可见的当前句前缀重新识别，句尾提交最终文本。首字计时从去除前导静音后的样本开始；定稿滞后为模型返回时刻减去该段音频结束时刻。这里测量模型进程，有已知句界，浏览器麦克风、自动断句和页面渲染需在接口接通后另测。内存分别记录 MLX 分配峰值与进程 RSS 峰值。试听使用同一句中文，生成音频通过有限振幅和非静音检查，听感可在验证页比较。

转写材料由 macOS Tingting 朗读本项目的中文测试句。克隆参考录音与逐字稿取自 Qwen 模型作者发布的示例，仅用于本地验证。[官方克隆示例](https://github.com/QwenLM/Qwen3-TTS#voice-clone)

如需复测浏览器首段字幕，在安装 Google Chrome 的这台 Mac 上运行 `.venv/bin/python phase1/browser_probe.py`。测试通过独立的浏览器配置目录和随机回环端口，在两秒采样窗口结束后提交真实音频，等待模型返回和页面绘制，再记录耗时。结果保存在 `.phase1/browser.json`。所有素材均可重复使用，无需麦克风权限。
