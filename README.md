# EZ Voice · 达芬奇角色配音

只做声音的 DaVinci Resolve Studio 插件。当前是 **0.2.0 验证预览版**，先验证火山完整工作流；其他配音平台保留接入，等待真实账号验收。

- 播放头取音、角色整轨、多时间线、片段颜色筛选。
- 识别台词、逐句编辑、批量翻译、角色音色库、外部样音。
- 先试一句、批量生成、失败重试、版本试听、原位回填、静音与恢复原声。
- 默认火山，可选 MiniMax、Fish Audio、ElevenLabs。
- 简洁桌面界面，密钥在设置中输入并使用系统加密保存。
- 一键安装后从 **工作区 → 脚本 → EZ Voice** 打开。

## 当前验证范围

已在 Apple Silicon Mac、macOS 26.5、DaVinci Resolve Studio 21.2 实测火山识别、配音、豆包翻译，以及 24/25fps 跨时间线批量回填。

真实测试包含两条时间线、12 个原声片段，橙色 4 个、蓝色 8 个；逐条核对回填起止帧，并验证部分失败续作、防重复与原片段保护。另对用户新增的 6 段音频完成真实识别，共 48 句台词，选取三个源片段各一句完成配音回填。500 句界面选择与提交、125 句分组翻译另外有隔离的自动测试。

**待验证**：Windows 真机；另外三家真实账号；火山 S_ 音色槽位复刻；ElevenLabs 原声情绪保留；非整数帧率工程。商业签名、公证尚未配置，不能视为正式商用发布。

## 开发

```sh
npm ci
npm test
npm run check
npm run test:ui
npm run preview
```

界面测试需要 Google Chrome。音频实测需要先构建 `runtime/ffmpeg` 和 `runtime/ffprobe`；组件不存在时该测试明确跳过，不算通过。`tests/native-*.cjs` 必须在获授权的达芬奇测试工程里手动运行，不属于普通 CI，可能调用付费接口。

`lib/engine.cjs` 管理任务与批次；`lib/resolve.cjs` 对接时间线；`lib/providers.cjs` 对接云端；`lib/resolve-host.lua` 承载达芬奇脚本桥；`ui/` 为桌面界面；`scripts/` 管理安装和打包。

## 安装包与本机数据

打包命令为 `npm run package`。需先按 `scripts/build-audio-runtime.sh` 构建两平台音频组件，并准备经官方校验的 Node.js 运行组件。发行包包含开源组件许可证、FFmpeg 源码和构建脚本；达芬奇官方 SDK 与 Electron 使用用户本机安装版本。

仓库只保存源代码、测试程序、脱敏验证摘要及进度。密钥、真实测试工程、用户测试音频、台词、生成结果、运行组件和本机路径日志不上传。

使用步骤见 [使用说明](使用说明.txt)，验证边界见 [验证记录](验证记录.txt)，开发依据见 [官方资料](docs/官方资料.txt)。
