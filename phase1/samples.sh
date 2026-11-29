#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
mkdir -p .phase1/audio
sentence() {
    say -v Tingting -o ".phase1/audio/$1.aiff" "$2"
    afconvert -f WAVE -d LEI16@16000 -c 1 ".phase1/audio/$1.aiff" ".phase1/audio/$1.wav"
}
sentence sample '请打开语音工作台。今天下午三点，我们在上海见面。最后的数字是七二九。'
sentence mixed '会议记录保存在 Mac 上。请在十点半打开 OpenSpec，核对今天的任务。'
sentence names '李明和王芳已经到达杭州东站。请稍等，下一班车将在五分钟后出发。'
curl -fsSL --retry 3 'https://qianwen-res.oss-cn-beijing.aliyuncs.com/Qwen3-TTS-Repo/clone.wav' -o .phase1/audio/reference.wav
