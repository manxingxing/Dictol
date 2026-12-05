# 移植并优化 macOS 原生 Liquid Glass 效果（划词工具栏、解释弹窗与翻译弹窗）

- 完成日期：2026-12-05

## 结果与改动

- 从 `feat/liquid-class`（commit `ae0a970`）移植 macOS 原生 Liquid Glass 改动到 `main`，忽略分支内的预编译 `.node` 二进制并重新编译 `native/macos/prebuilds/darwin-arm64/macos.node` 与 `darwin-x64/macos.node`。
- 扩展 `@dictol/macos-native`（`native/macos/src/selection_panel.h`、`selection_panel.m`、`addon.mm`、`build.mjs`、`index.js`、`index.d.ts`），新增 `isLiquidGlassSupported`、`attachLiquidGlass`、`attachSelectionPanelLiquidGlass`，支持 `cornerRadius`、`style`（`regular` / `clear`）、`interactive`、`tintColor`（`#rrggbb` / `#rrggbbaa`）与 `clipContent`（按需为含不透明原生子视图的窗口设置 `contentView.layer` 连续圆角裁切并链接 `QuartzCore`）。
- 贴合 macOS 原生 Look Up（`NSPopover`）质感调优：
  - 经实测对比：原生 Look Up 使用 `NSGlassEffectViewStyleRegular`（无原生 `tintColor`）实现大半径柔和模糊与镜面高光边；`Clear + tintColor` 会显得过透并弱化柔光模糊，而给 `Regular` 直接设原生白色 `tintColor` 反而会使玻璃发灰。
  - 最终方案：划词工具栏（`cornerRadius: 22`、`interactive: true`、`clipContent: false`）、解释弹窗（`cornerRadius: 18`、`clipContent: true`）与翻译弹窗（`cornerRadius: 18`、`clipContent: false`）原生层统一采用 `style: 'regular'`、`tintColor: null`，渲染层通过 CSS 叠加柔和的深/浅色半透明底色（工具栏浅色 `rgb(255 255 255 / 45%)` / 深色 `rgb(24 24 28 / 36%)`，解释与翻译弹窗 `light-dark(rgb(255 255 255 / 48%), rgb(24 24 28 / 38%))`），同时将 `glass` 模式下 `--border` 改为半透明前景混合色。
- 划词解释弹窗保持词典内容区 `selectionExplanationView` 不透明背景（`#ffffff` / `#232323`），不引入 `src/preload/selection-entry.ts` 与 `resources/dictionary-entry.css` 的透明化规则，并通过 `clipContent: true` 保证底部 18px 连续圆角精确裁切。
- 为翻译弹窗（`selectionTranslationWindow`、`src/preload/selection-translation.ts`、`src/renderer/src/selection-translation/main.tsx`、`SelectionTranslationWorkbench.tsx`、`selection-translation.css`）接入原生 Liquid Glass 与半透明玻璃卡片样式，并为译文结果卡片补齐与上方语言/原文区一致的 `border border-border` 细边框。
- 引入并扩展 `tests/native/macos/panel.cjs`，覆盖 `cornerRadius`、`tintColor`、`clipContent` 参数校验及 `NSGlassEffectView` 挂载与动态更新生命周期验证。

## 验证与剩余事项

- `npm --prefix native/macos run build` 与 `node native/macos/build.mjs --target x86_64-apple-darwin`：均通过，0 警告。
- `node_modules/.bin/electron tests/native/macos/panel.cjs`：通过（macOS 27.2.1 + Electron 44.9.3）。
- 通过真实 Electron 渲染截屏在纯白网页（含彩色圆点）与深色背景上同步验证了划词工具栏、语境查词、词典查词（不透明内容区）与翻译弹窗在浅色与深色模式下的视觉效果：浅色洁白不发灰且透出柔和彩晕，深色深邃锐利并保留原生亮边，词典区保持不透明并精确圆角裁切。
- `node --test tests/main/sandboxed-preloads.test.mjs`：通过。
- `npm run typecheck` 与 `npx electron-vite build`：通过。
- `npx eslint`（本次修改的全部 JS/TS 文件）：通过（0 errors, 0 warnings）。
- 未验证项：尚未在旧版 macOS（< 26）与 Windows 上实机回归回退逻辑。
