# 剪贴板图片翻译

- 状态：active
- 创建日期：2026-11-30

## 目标与范围

为 macOS 和 Windows 的「翻译剪贴板内容」增加图片输入。托盘、应用菜单和快捷键共用现有主进程入口。用户触发后读取剪贴板，按图片优先的规则选择输入，复用现有原生 OCR、翻译浮窗和识别提示窗口。 [剪贴板入口](../../../src/main/action/clipboard-translation.ts) · [托盘菜单](../../../src/main/tray-manager.ts) · [应用菜单](../../../src/main/app-menu.ts) · [快捷键](../../../src/main/app-runtime.ts)

输入范围是剪贴板直接提供的图片数据和纯文本。文件引用、图片 URL 和 HTML 中的图片链接不作为图片数据。每次都按 `clipboard.read()` 的条目顺序选中第一个包含图片的条目，再按该条目 `types` 的顺序取第一个 `image/*` 格式。

### 验收标准

- 剪贴板有图时只处理第一个图片条目及其第一个图片格式。同批文本不参与翻译。第一个图片格式为 JPEG、后面还有 PNG 时，读取并识别 JPEG 表示。
- 纯文本去掉首尾空白后沿用现有翻译流程。剪贴板没有可翻译内容时直接返回，无提示窗和翻译请求。
- 选中的格式为 PNG 时直接交给原生 OCR。需要在 Node 层转码时，用现有 `sharp` 将选中的图片数据转成 PNG。
- OCR 文本送入现有翻译浮窗。选中的图片格式读取或解码失败时，在当前鼠标附近复用现有提示窗口显示「无法读取剪贴板图片」，并结束本次请求。OCR 成功返回空白时，显示「没有识别到文字」。

## 步骤与进度

- [x] 核对 Electron 剪贴板 API、主进程入口、原生 OCR、`sharp` 和提示窗口的复用位置。
- [x] 在 `ClipboardTranslationAction` 中基于一次 `clipboard.read()`，按条目和 MIME 类型的返回顺序选中第一个 `image/*`，通过 `getType()` 读取该格式。没有图片才读取同一批条目中的非空 `text/plain`。在输入边界校验选中的图片数据并返回可识别的读取或解码错误。
- [x] 复用 macOS `recognizeMacText` 和 Windows `recognizeWindowsText`。用 `sharp` 转换需要转码的图片，复用现有 OCR 语言、macOS 识别模式和文本拼接。图片识别结果采用截图翻译的文本长度限制，再交给现有翻译浮窗。 [原生 OCR 接口](../../../native/ocr/index.d.ts) · [文本拼接](../../../src/main/ocr/ocr-translation.ts) · [现有 `sharp` 用法](../../../src/main/lib/dictionary-context-image.ts)
- [x] 从现有截图翻译入口复用非聚焦提示窗口及其关闭行为。截图入口用选区定位，剪贴板入口用触发时的鼠标位置定位。区分读取或解码失败、OCR 运行失败和空识别。连续触发时，让最新请求决定翻译结果和提示，覆盖迟到的旧结果。 [提示窗口逻辑](../../../src/main/ocr/ocr-status-window.ts) · [现有提示页面](../../../src/renderer/screenshot-progress.html)
- [x] 新增剪贴板翻译回归用例，完成自动化验证。 [剪贴板翻译测试](../../../tests/main/clipboard-translation.test.cjs)
- [ ] 完成 macOS、Windows 的系统剪贴板和桌面入口验收。记录结果后归档，并更新实施记录及建档记录的计划链接。

## 关键决策

- 剪贴板同一条目可以同时携带图片和文本。用一次 `clipboard.read()` 获取条目和类型，再按需读取选中的内容。Electron 44.9.3 通过 `getType()` 延迟向系统剪贴板取数据，期间其他应用仍可能更改系统剪贴板。 [Electron 44.9.3 剪贴板实现](https://github.com/electron/electron/blob/v44.9.3/shell/browser/api/electron_api_clipboard.cc#L268-L304)
- 条目选择和格式选择遵循剪贴板返回顺序。确定输入后，再决定是否为现有 PNG OCR 接口转码。选中格式不可读或不受支持时按图片读取失败处理。以两端系统截图与浏览器复制图片为典型来源验证格式兼容性。
- 在主进程完成图片选择、按需转换和本地 OCR。向翻译流程交付 OCR 文本，剪贴板原始图像在本次识别完成后释放。提示窗口只接收可显示的状态文字。

## 验证

- `npm run typecheck`、改动文件的 ESLint 与 Prettier 检查，以及 `git diff --check` 通过。`node --test tests/main/clipboard-translation.test.cjs tests/main/screenshot-translation.test.cjs tests/main/ocr-language.test.cjs tests/main/ocr-routing.test.cjs` 共 29 项通过，覆盖格式顺序、图文共存、PNG 直传、JPEG 转码、纯文本、空内容、文件引用、读取失败、坏图、空识别和并发触发。
- 在 macOS 的 Electron 44.9.3 中，用合成 `ClipboardItem` 验证 JPEG、PNG 和纯文本交付翻译入口。Apple Vision 实际识别了两种图片，真实提示窗口正确显示坏图和空识别消息、不取焦点并自动关闭。测试以替身提供剪贴板输入和接收翻译文本。
- 下一步在 macOS 和 Windows 分别用系统截图和浏览器「复制图片」验证托盘入口，记录实际 MIME 和翻译浮窗结果。实机覆盖转码、图文共存、纯文本、空剪贴板、图片错误、空识别，并回归原截图翻译的进度和错误提示。Windows 已验证主进程按平台设置调用 OCR，待 Windows 环境验证实际系统剪贴板和 Windows.Media.Ocr。
