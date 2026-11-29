# 清理 OCR 平台支持标志

- 记录日期：2026-11-29
- 关联计划：[清理 OCR 平台支持标志](../../exec-plans/active/2026-11-29-remove-ocr-supported-flag.md)

## 结果与改动

- macOS 和 Windows 上恒为真的 OCR 平台标志已删除。清理主进程 `app-runtime.ts`、`app-menu.ts`、`tray-manager.ts` 及取词和截图翻译控制器的相应条件。
- 同步删除取词状态的 `ocrSupported` 和截图翻译状态的 `supported`，更新 preload 类型及键盘、取词设置页的显示条件。
- `src/shared/ocr.ts` 中仍有 AI 服务和解释弹窗使用的 `OcrAiExplanation` 类型，实施时修正删除整个文件的原计划，保留类型定义。
- 清理悬停快捷键、划词工具栏测试中的旧 mock 和 Linux 用例，修正截图翻译测试的旧 OCR 配置 mock。

## 验证与剩余事项

- `rg -n 'OCR_SUPPORTED|ocrSupported' src tests` 无匹配。
- `npm run typecheck` 通过。`node --test tests/main/{hover-shortcuts,selection-toolbar-lifecycle,screenshot-translation,ocr-routing}.test.cjs` 的 26 项测试全部通过。
- 对改动源码和测试执行 ESLint、Prettier 检查通过，`git diff --check` 通过。
- 客户端验收待完成，当前缺少桌面交互工具及 Windows 运行环境。需检查两个平台的快捷键设置、截图翻译菜单和托盘入口，以及 macOS 屏幕录制权限和系统设置入口。计划保持 active，验收后归档并更新链接。
