# Cinema 012 · 设置里的连接结果

基线为 cinema-iteration-011（5524d67）。录音和剧本工作都需要先知道能否访问服务，音色目录的延迟不应阻塞使用已有的 Voice ID。

现场复现了两类问题。早先两次测试，平台返回 HTTP 400，明确指出把密钥 ID 当作 API Key。重新保存后，新密钥读取模型约一秒返回 HTTP 200，含 eleven_v4；假密钥对照返回 401。用同一新密钥读取音色目录的多次只读调用超时，最长观察 50 秒。无法从这些响应判断服务端超时原因。没有生成音频或验证合成权限。

本轮验收要求为实际读取模型、15 秒网络截止、设置页留有可读结果。连接操作只保存当前平台；可切换页签，退出重开仍可看到本次结果，通信丢失时界面 20 秒恢复；改密钥后旧结果失效。音色目录有单独的超时说明。批量生成、原片段回填和凭据格式沿用已有实现。本轮不涉及模型生成。

依据为 [ElevenLabs 官方鉴权](https://elevenlabs.io/docs/api-reference/authentication)、[模型目录](https://elevenlabs.io/docs/api-reference/models/list)及[密钥管理](https://elevenlabs.io/docs/help-center/technical/how-do-i-authorize-myself-using-an-api-key)。模型列表验证范围限于读取权限，付费配音用后续真实测试验收。

回滚代码可检出 cinema-iteration-011。在 Mac 上可重新运行 0.7.0 一键安装包，不替换本机凭据或用户工程。Windows 只验证打包。回归覆盖只读请求、错误的密钥或权限、响应超时、关窗切页、重复点击、迟到响应和保存失败。
