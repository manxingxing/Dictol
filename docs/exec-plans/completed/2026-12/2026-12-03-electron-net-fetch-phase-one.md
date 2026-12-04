# 第一批在线翻译和语音请求迁移到 Electron 网络栈

- 状态：completed
- 创建日期：2026-12-03
- 完成日期：2026-12-03

## 目标与范围

第一期将指定的 8 个在线翻译服务和 3 个在线语音服务迁到 Electron 主进程的 Chromium 网络栈，让请求使用默认会话的系统代理或 PAC。迁移前服务使用 Node.js 全局 `fetch`，其代理配置独立于 Electron 会话。 [Electron 网络文档](https://www.electronjs.org/docs/latest/api/net)

| 服务                                 | 涉及文件和请求                                                                                                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Google 在线                          | [`google-web.ts`](../../../../src/main/translation/google-web.ts) 的翻译 POST。                                                                                                                  |
| Google Cloud、微软、DeepL            | [`providers.ts`](../../../../src/main/translation/providers.ts) 中各自的翻译 POST。                                                                                                              |
| 百度、火山                           | [`baidu.ts`](../../../../src/main/translation/baidu.ts) 和 [`volcano.ts`](../../../../src/main/translation/volcano.ts) 中各自的签名请求。                                                        |
| 有道在线                             | [`youdao-web.ts`](../../../../src/main/translation/youdao-web.ts) 的首页、取密钥和翻译 POST。                                                                                                    |
| 必应在线                             | [`bing-web.ts`](../../../../src/main/translation/bing-web.ts) 的会话初始化和翻译 POST，包括会话失效后的重试。                                                                                    |
| Azure Speech、ElevenLabs、Fish Audio | [`azure-speech.ts`](../../../../src/main/tts/azure-speech.ts)、[`elevenlabs.ts`](../../../../src/main/tts/elevenlabs.ts)、[`fish-audio.ts`](../../../../src/main/tts/fish-audio.ts) 的合成请求。 |

范围止于上表的 14 处直接请求。OpenAI SDK 路径（AI 解释、兼容翻译与朗读、模型列表）、系统翻译与系统朗读、网页词典和开发代理、词典图片读取属于本期范围之外。

### 验收标准

- 本期请求通过 Electron 网络栈发出。使用本地测试代理验证 Chromium 实际建立了代理连接，并用系统代理环境验证「Google 在线翻译」从现有桌面入口返回译文。
- Google 在线继续用固定 URL 和 POST 表单，5000 字及表单保留字符可逐字读取。其他服务保留各自的方法、端点、请求头、签名、请求体和结果解析，现有取消、超时及错误处理继续工作。
- 有道首页返回多个 `Set-Cookie` 时，译文请求使用本次获取的 `OUTFOX_SEARCH_USER_ID`。必应直接访问 `www.bing.com` 获取会话参数并向同一域名发翻译 POST，且会话过期时刷新后重试。
- 三个语音服务通过现有合成入口返回可读取的音频，HTTP 错误仍交由 `TtsService` 处理。

## 步骤与进度

1. [x] 核对 11 个服务的直接调用、Electron 44.9.3 的接口和源码、现有 Google 长文本回归测试。实测直接访问必应页面并发翻译 POST，可在禁止重定向时完成翻译。
2. [x] 用户 review 通过后，在 `tests/` 建立实际 Electron 的回归夹具，迁移指定翻译与合成请求，保留服务入口和 `AbortSignal`。
3. [x] 迁移必应会话初始化和有道的整条请求链，验证必应的同域 POST、会话刷新和有道的多 `Set-Cookie` 解析、显式 Cookie 发送。
4. [x] 用本地代理、真实翻译提供商和 macOS 当前系统代理验证网络调用，检查变更范围并归档计划。

## 关键决策

- **直接迁移请求。** 14 处调用使用默认会话的 `net.fetch`。生产代理配置由 Electron 管理，现有主进程在 `app.whenReady()` 后注册 IPC。 [应用启动](../../../../src/main/index.ts#L34) · [Electron `net.fetch` 文档](https://www.electronjs.org/docs/latest/api/net#netfetchinput-init)
- **必应使用同一域名。** 直接请求 `https://www.bing.com/translator?mkt=zh-CN`，从该地址构造同域 `/ttranslatev3`。两步均使用 `net.fetch` 和 `redirect: 'error'`，保持已验证的同域行为。 [必应实现](../../../../src/main/translation/bing-web.ts#L37)
- **认证沿用适配器提供的请求头。** 回环探针确认 Electron 默认会话 Cookie 会覆盖有道请求的显式 Cookie。迁移请求统一使用 `credentials: 'omit'`，服务仍可读取 `Set-Cookie` 并显式发送本次获取的 Cookie、API Key 或签名头。 [有道实现](../../../../src/main/translation/youdao-web.ts#L36)

## 验证

- `node --test tests/main/electron-online-services.test.mjs` 通过。实际 Electron 44.9.3 完成 11 个服务的本地回归，覆盖 Google 5000 字表单和 429、认证与签名请求、必应会话刷新、有道多 Cookie、语音字节和错误、代理 HTTPS CONNECT 和取消。 [回归测试](../../../../tests/main/electron-online-services.test.mjs)
- `node --test tests/main/translation-position.test.cjs tests/main/clipboard-translation.test.cjs tests/main/ocr/ocr-translation.test.mjs` 共 30 项通过。`npm run typecheck`、改动文件的 ESLint、Prettier 和 `git diff --check` 通过。
- macOS 上用独立 Electron 窗口调用现有 `translation:start` IPC，Chromium 选择当前系统代理并成功返回 Google 译文。另用临时 PAC 代理观察到真实 HTTPS CONNECT 并得到译文。有道和必应通过 `TranslationService` 真实翻译成功，必应在禁止重定向时完成 GET 和 POST。
- 需要凭据的服务通过本地测试数据验证。Windows 实机、安装包和其他代理环境未验证。
