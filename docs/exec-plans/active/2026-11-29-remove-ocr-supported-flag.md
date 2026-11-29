# 清理 OCR 平台支持标志

- 状态：active
- 创建日期：2026-11-29

## 目标与范围

Dictol 的支持平台为 macOS 和 Windows，`OCR_SUPPORTED` 在这两个平台上恒为 `true`。删除该常量及由它派生的 IPC 字段，简化 OCR 快捷键、截图翻译入口和相关设置的显示条件。

验收时，源码和测试均无 `OCR_SUPPORTED` 或 `ocrSupported` 引用，截图翻译状态已移除固定的 `supported` 字段。macOS 和 Windows 的快捷键配置、冲突反馈、菜单和托盘入口正常，macOS 仍可查看屏幕录制权限并打开系统设置。

## 步骤与进度

- [x] 排查常量引用、IPC 字段、设置页和测试，确定清理范围。
- [x] 删除 `src/shared/ocr.ts` 中的常量，清理 `src/main/` 下 `app-runtime.ts`、`app-menu.ts`、`tray-manager.ts`、`controller/word-capture.ts` 和 `controller/screenshot-translation.ts` 中的 OCR 平台条件。
- [x] 在主进程和 `src/preload/index.ts` 的 `WordCaptureStatus` 中移除 `ocrSupported`，在 `src/shared/translation.ts` 的 `ScreenshotTranslationStatus` 中移除 `supported`。更新控制器返回值及 `KeyboardSettingsPage.tsx`、`WordCaptureSettingsPage.tsx` 中的显示条件。
- [x] 清理 `tests/main/hover-shortcuts.test.cjs` 和 `tests/main/selection-toolbar-lifecycle.test.cjs` 中的常量 mock，删除 Linux 拒绝注册 OCR 快捷键的用例，保留 macOS 和 Windows 快捷键行为覆盖。
- [x] 完成自动化验证，记录结果及未验证项，补齐当前实施结果的变更历史。
- [ ] 完成 macOS 和 Windows 客户端验收后归档计划，并更新变更历史中的计划链接。

## 关键决策

- 实施前发现 `src/shared/ocr.ts` 还定义了被 AI 服务和解释弹窗引用的 `OcrAiExplanation` 类型，因此修正原计划，保留文件及类型，删除其中的平台支持常量。
- 保留悬停 OCR 快捷键等待 IPC 就绪的时序、空快捷键处理、IPC 发送方和参数校验，以及快捷键注册失败时的配置回滚。
- 键盘设置继续使用现有 TanStack Query。在查询返回数据后显示悬停查词、语境查词和截图翻译设置，并使用返回的注册状态提示失败。屏幕录制行继续由取词设置页外层的 macOS 权限区块控制。
- 保留划词能力检测、原生 OCR 平台分派和 macOS 权限处理。继续使用现有配置格式及快捷键默认值。
- 验证时发现截图翻译测试的旧 mock 与当前识别接口不一致。更新 `tests/main/screenshot-translation.test.cjs`，让两个平台都返回 OCR 配置，并校验识别函数接收完整配置对象。

## 验证

- `rg -n 'OCR_SUPPORTED|ocrSupported' src tests` 无匹配，退出码为 1，符合预期。
- `npm run typecheck` 通过，覆盖主进程和 renderer。
- `node --test tests/main/{hover-shortcuts,selection-toolbar-lifecycle,screenshot-translation,ocr-routing}.test.cjs` 通过，26 项测试全部成功。首次运行时截图翻译 3 项失败，修正旧 mock 后全部通过。
- 对本任务改动的源码和测试执行 `./node_modules/.bin/eslint <改动文件>` 及 `./node_modules/.bin/prettier --check <改动文件>`，均通过。`git diff --check` 通过。
- 未验证 macOS 和 Windows 客户端的快捷键设置、截图翻译菜单和托盘入口，以及 macOS 屏幕录制权限状态和打开系统设置的动作。当前工具缺少桌面交互能力及 Windows 运行环境，现有测试以模拟环境覆盖相关行为。
- 下次从客户端验收继续，完成后归档本计划。当前实施结果见[变更历史](../../histories/2026-11/2026-11-29-remove-ocr-supported-flag.md)。
