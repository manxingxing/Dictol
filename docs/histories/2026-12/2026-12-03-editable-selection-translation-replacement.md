# 可编辑文本选区即时翻译并替换

- 完成日期：2026-12-04
- 关联计划：[editable-selection-translation-replacement](../../exec-plans/active/2026-12-03-editable-selection-translation-replacement.md)

## 结果与改动

- **双平台原生可编辑选区捕获与写回（`native/accessibility`）**：
  - 在 `native/accessibility/index.{js,d.ts}`、`build.mjs` 统一新增 `captureEditableSelection`、`replaceEditableSelection`（返回 `confirmed` / `unconfirmed` / `rejected` 三态）与 `releaseEditableSelection`。
  - macOS 新增 `native/accessibility/macos/src/editable_replacement.{h,m}` 并接入 `addon.mm` 与 `macos/build.mjs`，实现 AX 权限与焦点检查、按需激活并可恢复的 `AXManualAccessibility`/`AXEnhancedUserInterface`、Range/TextMarker 双路径快照、无选区时 `Cmd+A` 自动全选并轮询确认、完整 `NSPasteboard` 备份与双阶段 `changeCount` 租约守卫、`CGEventPostToPid(Cmd+V)` 粘贴与 AX 写回验证。
  - Windows 新增 `native/accessibility/windows/src/editable_replacement.rs` 并接入 `lib.rs`、`Cargo.toml`、`index.d.ts`，实现捕获阶段独立 UIPI 完整性级别校验、UIA `TextPattern`（及单行 Win32 `Edit` `EM_GETSEL`/`EM_SETSEL`/`EM_REPLACESEL`）选区快照与无选区自动全选、写回阶段先等待修饰键并全量安全备份可复制格式（含应用注册格式、屏蔽 `Win+V` 历史、遇不可备份/延迟渲染失败于清空前中止）、紧邻 `SendInput(Ctrl+V)` 前原子重检焦点/控件/内容/剪贴板序列号、以及 UIA 写回验证与租约恢复。
- **第二语言配置、全语种 `eld` 识别与 macOS 系统翻译修复**：
  - 引入 `eld`（`eld/medium`）并在 `src/shared/translation-language.ts` 实现 `detectLanguage`（全语种不强行向 6 语种收敛，叠加 CJK/混排词权与低置信度/小分差短词偏好加权）与 `resolveTargetLanguage`。
  - 在配置、服务、IPC、preload 与设置页新增互斥自动互换的「第二语言」（`secondaryTargetLanguage`）；翻译页与划词/截图/剪贴板翻译弹窗在 `sourceLanguage === 'auto'` 且用户未手动指定目标语言时自动互译，手选目标语言或互换后严格尊重手选。
  - 修复 `src/main/translation/system.ts` 与 `native/system-translation/main.swift`：根治 `annotation` 等短词误判德语并触发系统下载窗的问题；前置 `LanguageAvailability().status(from:to:)` 区分 `.unsupported` 与 `.supported`，`macOS 26+` 直接使用 `TranslationSession(installedSource:target:)` 禁止下载弹窗，`macOS 15.x` 预检后使用 `.translationTask`。
- **「翻译并替换」主进程编排与快捷键配置**：
  - 在 `src/main/translation/service.ts` 新增仅供「翻译并替换」使用的 `translateWithFallback` 顺序回退；扩展 `src/main/ocr/ocr-status-window.ts` 复用非抢焦点浮窗显示「翻译中…」与三态反馈；新增 `src/main/accessibility/editable-replacement.ts` 与 `src/main/action/replace-editable-selection.ts`。
  - 在「设置 → 键盘」（`KeyboardSettingsPage.tsx`）新增默认为空的「翻译并替换」全局快捷键配置（前端通过 TanStack Query/Mutation 接入），并在 `AppRuntime` 与 `TranslationController` 中完成注册、冲突回滚与清理。

## 验证与剩余事项

- 已通过：`npm run build`（含 `typecheck:node` / `typecheck:web` / `electron-vite build`）、改动文件 ESLint（0 error / 0 warning）、`node --test tests/main/*.test.cjs`（122/122 通过）、macOS 原生测试（`editable-replacement.m` 覆盖严格写回校验与剪贴板 fail-closed 备份）与 `arm64`/`x64` 构建、Windows Rust `cargo check`/`cargo test`（6/6）及 `cargo xwin build --release` 交叉编译、macOS `dictol-system-translation` 双架构构建与 stage。
- 2026-12-04 Review 修订：修复 Windows `OpenClipboard` 自有 message-only `HWND` 与清空失败回滚、双平台剪贴板不完整备份 fail-closed、粘贴前租约校验顺序与 Windows 持锁记录序列号、Windows UIA 选区端点位置校验、双平台写回验证去假阳性、`ReplaceEditableSelectionAction` 原生捕获串行化，以及 macOS Electron `AXManualAccessibility` 只写属性激活。
- 待实机验收：macOS 真实外部应用（含辅助功能授权、Apple Translation XPC 与多编辑器验证）和 Windows 实机（UIA 选区、UIPI 提权拦截、Office/浏览器多格式剪贴板恢复与 `SendInput` 粘贴）端到端测试；完成后归档执行计划。
