# 按生效范围拆分快捷键设置

- 完成日期：2026-12-04

## 结果与改动

- `KeyboardSettingsPage.tsx` 使用现有设置组件显示「全局快捷键」和「应用内快捷键」两个区域。搜索词条和页面内查找归入应用内区域。变基时将主分支已添加的「翻译并替换」保留在全局区域。
- 单词典模式下，应用内区域显示上一个和下一个词典的快捷键，按平台显示 `⌘` 或 `Ctrl`。

## 验证与剩余事项

- `npm run typecheck:web`、对快捷键设置页执行的 Prettier 和 ESLint 检查均通过。
- 用模拟快捷键状态渲染设置页，验证 macOS 和 Windows 的按键显示、两种词典模式下的分组，以及「翻译并替换」位于全局区域。用模拟 Electron 窗口验证切换词典的菜单回调只接受聚焦的主窗口，且仅在单词典模式提供。
- `node --test tests/main/hover-shortcuts.test.cjs tests/main/clipboard-translation.test.cjs tests/main/screenshot-ocr.test.cjs` 和 `node --test tests/main/translation-language.test.cjs` 通过，共 27 项。未在桌面窗口中手动按键验证。
