# 实现截图翻译冻结选区

- 完成日期：2026-11-30（代码实施）
- 关联计划：[截图翻译使用原生冻结选区](../../exec-plans/active/2026-11-30-frozen-region-screenshot-translation.md)

## 结果与改动

- macOS `native/ocr/macos/src/frozen_region.m` 和 Windows `native/ocr/windows/src/frozen_region.rs` 在各显示器采集后显示原生框选窗口。两端从用户看到的同一帧裁出独立图像，确认或取消后释放整屏快照。更新 macOS 两个架构与 Windows x64 的 OCR 预构建。
- `ScreenshotTranslationAction` 在进度提示后，通过原生裁剪图句柄调用现有 OCR 并展示翻译。移除透明 Electron 框选页面、preload 和专用 IPC，取消等遮罩消失后再抓图的 80 ms 延时。实施范围是截图翻译，悬停查词和 AI 语境查词属于回归验证。

## 验证与剩余事项

- `npm run typecheck`、`electron-vite build`、主进程相关 ESLint、`git diff --check`、19 项相关主进程用例和 macOS 合成 Retina 裁剪测试通过。macOS 原生模块构建通过，Windows x64 完成交叉构建和导出核对。
- macOS 原生套件在沙箱出现两项可在基线复现的失败。桌面会话复跑，启用的 7 项全部通过，2 项桌面抓取测试按配置跳过。执行计划保持活动状态。
- 增加[实机验证脚本](../../../tests/main/ocr/frozen-screenshot-smoke.cjs)，通过定时换字验证同帧 OCR，覆盖副屏和 Esc 的验证入口，并记录主进程 RSS。脚本通过 `node --check`、ESLint 和 Prettier。
- macOS 单块 2× Retina 屏已在桌面会话通过同帧 OCR、实际截图翻译入口交接、最小选区重画和五次取消验证。两次测试的主进程 RSS 峰值约 254–256 MiB，五次取消后约 198–201 MiB。复跑时 WindowServer 约为 119 MiB。
- 2026-11-30 用户确认 macOS 客户端实测通过。混合缩放双屏尚无单独记录，Windows 实机验收待补。
