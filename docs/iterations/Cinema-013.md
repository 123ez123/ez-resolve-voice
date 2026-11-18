# Cinema 013 · 两分钟剧本分轨配音

基线 cinema-iteration-012（643c81c）。目标是让编导能审阅角色原词和情绪，由同一角色保持同一音色、同一轨道、同一片段颜色。反应镜头的停顿属于剪辑节奏，单独改变句间留白无需再次提交声音生成。

DeepSeek 以 JSON 回传角色、原词、中文表演指导和可选演法标签，后台逐字保序核对。Eleven v4 以方括号传递标签和表演指导。达芬奇按实际帧率排列整帧 WAV，批量回填前检查锁轨、占位和版本，重试核对已有片段。依据为 [DeepSeek JSON 输出](https://api-docs.deepseek.com/guides/json_mode/)、[ElevenLabs 音频标签](https://elevenlabs.io/docs/help-center/product/core-capabilities/text-to-speech/how-do-audio-tags-work-with-eleven-v3-and-v4)及本机 Resolve 21.2 Developer/Scripting/DaVinciResolveScript.pyi 的 AppendToTimeline、SetTrackName 和 SetClipColor。

Mac 实测先用两句打通双平台，再用自写《最后一盏灯》逐字对照 450 字、13 句。两种声音实际生成。独立听写在第八句检出复述，单句重配并调整表演后复核，原版保留。最终真人工编排留白与自然对白合计 2880 帧 / 24 fps；105.84 秒自然对白，整场正好 120 秒。新版实际代码经 Resolve 脚本桥确认小禾 7 个青绿片段、阿岚 6 个橙色片段，重复回填新增 0、复用 13。最终独立听写归一化编辑距离 11/450；这项指标用于文本复核，不能验证表演质量。单元 117 项、界面 97 项通过。Windows 打包，未做 Windows 真机听测或安装验证。音频与账号配置不随仓库发布。

回滚代码可检出 cinema-iteration-012；安装回滚可用上一版安装包。已放入达芬奇的声音保留原路径，测试用 WAV 位于本机文稿。已编排过的场次可在新时间线上排新版本，避免覆盖已有剪辑。每条时间线最多分配 16 种角色片段颜色。
