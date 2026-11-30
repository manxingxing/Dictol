# 实现剪贴板图片翻译

- 代码实施完成日期：2026-11-30
- 关联计划：[剪贴板图片翻译](../../exec-plans/active/2026-11-30-clipboard-image-translation.md)

## 结果与改动

- 托盘、应用菜单和快捷键共用现有剪贴板翻译入口。每次按 Electron 返回顺序处理第一张图片的第一个图片格式。选中的图片读取或解码失败时结束本次请求。剪贴板无图片时沿用纯文本翻译。 [剪贴板翻译入口](../../../src/main/action/clipboard-translation.ts)
- PNG 直接交给原生 OCR，需转码时使用现有 `sharp`。两端复用各自的 OCR 配置和翻译浮窗。剪贴板和截图翻译共用非聚焦提示窗口，剪贴板错误提示定位在触发时的鼠标附近。连续触发只采用最新剪贴板请求的结果。 [截图翻译入口](../../../src/main/action/screenshot-translation.ts) · [共用提示窗口](../../../src/main/ocr/ocr-status-window.ts) · [运行时清理](../../../src/main/app-runtime.ts)

## 验证与剩余事项

- `npm run typecheck`、改动文件的 ESLint 和 Prettier 检查、`git diff --check` 通过。剪贴板与截图 OCR 的相关自动化测试共 29 项通过。 [剪贴板回归测试](../../../tests/main/clipboard-translation.test.cjs)
- macOS Electron 合成数据测试通过，覆盖原生 Vision 识别 PNG 与 JPEG、纯文本提交、坏图与空识别的提示窗和自动关闭。待用 macOS、Windows 的系统截图、浏览器复制图片和托盘入口完成桌面验收。
