# 修复 macOS 15 系统翻译 helper 死锁超时

- 完成日期：2026-12-06

## 结果与改动

- 修改 [native/system-translation/main.swift](../../../native/system-translation/main.swift)：
  - 根因：此前 `Program.main()` 为 `static func main() async`，在 macOS 15 分支中于 `await MainActor.run { ... app.run() }` 内同步阻塞调用 `NSApplication.shared.run()`，占住串行 `dispatch_main_queue` 当前执行项，导致 SwiftUI `.translationTask`（以及任何需回到 `MainActor` / 主队列恢复的 `await` 续体）全部死锁无法执行，最终触发翻译超时。
  - 修复：将 `Program.main()` 改回同步 `static func main()`；macOS 26+ 分支通过 `Task` 调用 `translateInstalled(...)` 后 `exit(0)` 并由主线程 `dispatchMain()` 等待；macOS 15 分支直接在主线程调用 `NSApplication.shared.run()`（并用 `withExtendedLifetime(delegate)` 保活），将 `LanguageAvailability().status(from:to:)` 移至 `applicationDidFinishLaunching` 内的 `Task { @MainActor in ... }` 执行，确认 `.installed` 后再挂载 `TranslationView`。
- 重新构建并更新 [native/system-translation/prebuilds/darwin-arm64/dictol-system-translation](../../../native/system-translation/prebuilds/darwin-arm64/dictol-system-translation) 与 [native/system-translation/prebuilds/darwin-x64/dictol-system-translation](../../../native/system-translation/prebuilds/darwin-x64/dictol-system-translation)，并执行 `npm run system-translation:stage` 同步本机运行文件。
- 说明：`barcodes` 被误判为加泰罗尼亚语的问题已在 `a75b8938`（`fix: 缩小单个拉丁词的语言识别范围`）中修复，本次无需重复修改 `src/shared/translation-language.ts`。

## 验证与剩余事项

- `npm run system-translation:build -- --arch arm64`、`npm run system-translation:build -- --arch x64`、`npm run system-translation:stage` 均通过。
- `node --test tests/main/system-translation.test.cjs tests/main/translation-language.test.cjs`：8/8 通过。
- `npm run typecheck`：通过（`typecheck:node`、`typecheck:web` 无错误）。
- 实机验证 `darwin-arm64` 与 Rosetta 下的 `darwin-x64` helper 均能将 `barcodes`（`en -> zh`）译为「条形码」并正常退出；临时强制启用 macOS 15 AppKit/SwiftUI 分支编译探针实测 `en -> zh`（「条形码」）、`ca -> zh`（不支持语言对）、`fr -> zh`（`language-pack-unavailable`）全部快速返回并正常退出，无死锁。
- 未验证项：尚未在真实 macOS 15 Intel Mac 实机上运行验证。
