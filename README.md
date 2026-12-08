# MOOC 视频弹题助手

**请搭配 OCS Desktop 使用。** 这是支持自定义模型的中国大学 MOOC 视频弹题第三方用户脚本。启动自动答题后，脚本识别播放器里的单选、多选和判断题，调用模型选择答案，提交后检查视频是否恢复播放。

[下载最新版安装脚本](https://github.com/ya-hu666/mooc-popup-helper/releases/latest/download/mooc-popup-helper.user.js) · [版本记录](https://github.com/ya-hu666/mooc-popup-helper/releases)

## 安装与配置

1. 安装并打开 OCS Desktop，从 OCS Desktop 启动课程浏览器。 [OCS Desktop 官方项目](https://github.com/ocsjs/ocs-desktop)
2. 在该浏览器的脚本猫中导入 `mooc-popup-helper.user.js`，并按浏览器要求开启用户脚本支持。从源码构建时，文件位于 `dist/`。更新旧版时，用新版内容替换原脚本，保存后刷新课程页，即可沿用原有配置。 [脚本猫安装说明](https://docs.scriptcat.org/docs/use/open-dev/)
3. 在课程页展开「设置」，填写 API 地址、模型 ID 和 API Key，再点「保存」。新安装初始为空。可以点「使用 Google AI Studio」填入 Gemini 预设，也可以填写自己的 OpenAI 兼容接口。
4. 设置里的「纯文本测试」适用于文本模型。面板上的「连接测试」发送一张合成图片，用于验证图文输入。脚本猫首次访问自定义域名时可能弹出授权请求，确认是自己配置的域名后再授权。 [脚本猫 API 文档](https://docs.scriptcat.org/docs/dev/api/)
5. 点「启动自动答题」后播放课程视频，或用「提取预览」「AI 答案预览」检查当前弹题。点「暂停」停止运行。使用「单题联调」时，保持 OCS Desktop 运行并在它启动的浏览器中操作，先点「AI 答案预览」，再点「单题联调」。

| 配置项 | 填写方式 |
| --- | --- |
| API 地址 | 服务商提供的 HTTPS 基础地址，如 `https://api.example.com/v1`，也可填完整的 `/chat/completions` 地址。请填写无需重定向的地址，并去掉 URL 中的凭据、查询参数及片段。 |
| 模型 | 服务商提供的模型 ID。带图片的题目需要模型支持图文输入。 |
| API Key | 当前接口的密钥。切换接口时重新填写，改变同一接口的模型时可沿用已保存的密钥。 |

自定义接口使用 OpenAI 兼容的 Chat Completions 请求和 Bearer 鉴权。Google AI Studio 预设使用 Gemini 原生接口。使用预设模型 Gemini 3.8 Flash 时，遇到暂时性服务错误会尝试一次 Gemini 3.5 Flash-Lite。

## 数据与权限

AI 预览和自动答题会把题干、选项及其中的图片发送给所配置的模型服务。开启自动答题后，脚本收到有效的答案会在课程播放器内提交。连接测试使用合成题目。

API Key 保存在脚本猫的本地存储中，面板提供「清除 Key」。诊断日志包含版本、运行状态、时间和页面框架计数。脚本仅在中国大学 MOOC 课程学习页运行。

## 从源码构建

```shell
npm ci
npx playwright install chromium
npm run typecheck
npm test
npm run build
```

已有 Chrome 或 Chromium 时，也可用 `CHROMIUM_PATH` 指向浏览器可执行文件来运行测试。测试使用合成题目和模拟接口。发布资产为 `dist/mooc-popup-helper.user.js`。

## 许可证

本项目采用 [MIT 许可](LICENSE)。OCS RemotePlaywright 协议参考、署名和原始许可见 [第三方声明](THIRD_PARTY_NOTICES.md) 和 [OCS 许可证](OCS-LICENSE.txt)。
