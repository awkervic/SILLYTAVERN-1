# 酒馆管理

Windows 本地桌面应用。打开后即可进入对话和角色库。首次聊天前，在「模型服务」添加你的 API。

## 使用

- **在线 API** 在「模型服务」选「DeepSeek 官方」，填写 API Key，获取模型列表或手动填写模型 ID，然后保存。也可添加其他兼容 OpenAI Chat Completions 的 HTTPS 地址。
- **本地 API** 使用「本地 Ollama」或「自定义服务」。先启动自己的模型服务，再填写其 OpenAI 兼容基础地址。例如 Ollama 使用 http://localhost:11434/v1，LM Studio 常用 http://localhost:1234/v1。服务无需认证时，密钥留空即可。
- **角色库** 可快速创建或进入专业模式。专业模式包含核心身份、开场对话、世界书、聊天页美化和预览检查。可导入旧版 JSON、V2/V3 JSON 或带角色卡元数据的 PNG，可编辑后重新导出。
- **对话** 可直接与模型聊天，也可选择角色和开场方案。角色介绍仅在卡片展示。角色设定、系统规则与触发的世界书内容会发给所选模型。
- **数据目录** 默认使用「文档\酒馆管理数据」。选择空目录会复制当前资料，选择已有资料的目录会先询问是否切换。Google Drive 同步由其桌面应用负责，建议等同步完成后再切换设备。请避免多台设备同时修改同一资料库。API Key 使用系统加密，保存在本机应用配置中。

新建卡片使用 Character Card V2，导入的 V3 保留 V3 数据。PNG 输出附带 V2 元数据供兼容导入，V3 卡额外带 V3 元数据。图库、互动面板、样式、开场附加消息使用应用专用扩展字段。其他编辑器可能只识别标准字段。

世界书支持关键词与常驻条目，运行时使用近期消息进行匹配。AI 写描述和提取人物特征使用已配置的文本模型。AI 生成头像和图库图片需要支持 OpenAI Images API 并返回 b64_json 的生图模型，也可以直接上传本地图片。

## 源码运行与打包

在 Windows 上安装 Node.js 22.12 或以上版本，然后在本目录执行：

    npm ci
    npx electron --version
    npm start
    npm run build:win

打包结果在 dist/酒馆管理。保持目录完整，双击 酒馆管理.exe。

项目参考 [SillyTavern](https://github.com/SillyTavern/SillyTavern)、[Character Card V2 规范](https://github.com/malfoyslastname/character-card-spec-v2)、[Cherry Studio](https://github.com/CherryHQ/cherry-studio) 和 [DZMM 创作者中心](https://www.dzmm.ai/studio)。
