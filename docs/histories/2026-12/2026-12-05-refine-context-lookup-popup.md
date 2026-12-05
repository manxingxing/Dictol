# 语境查词弹窗采用确认版设计

- 完成日期：2026-12-05

## 结果与改动

- [弹窗入口](../../../src/renderer/src/selection-explanation/SelectionExplanationApp.tsx) 按当前模式应用[语境查词样式](../../../src/renderer/src/selection-explanation/selection-explanation.css)。顶栏和词义区共用中性窗面，接入现有的原生材质透明度。语境区使用一层淡灰绿底承载原句和整句译文，通过 [context-highlight.ts](../../../src/renderer/src/selection-explanation/context-highlight.ts) 切分原句并用绿色粗体突出目标词。
- [语境查词内容](../../../src/renderer/src/selection-explanation/OcrAiExplanation.tsx) 采用衬线词头和原句，调整释义、用法、译文间距与加载态骨架占位；扩展 [PronunciationButton.tsx](../../../src/renderer/src/selection-explanation/PronunciationButton.tsx) 支持可选文本标签，单词发音留在顶栏，原句朗读以「朗读 / 停止」按钮放在语境区右上角，顶栏按钮之间没有竖向分隔线。[渲染测试](../../../tests/main/selection-lookup.test.cjs) 覆盖目标词高亮切分、两种朗读入口的位置及加载态。
- 对照实机截图和确认稿，为浅色语境区使用 `#d2e7d4` 的 25% 半透明叠色。此前用 3% 的深绿强调色叠在中性窗面上，提亮时也削弱了绿色。浅绿叠色保留了底色的明度和能辨认的绿调。深色继续使用 7% 的强调色叠色。

## 验证与剩余事项

- `node --test tests/main/selection-lookup.test.cjs tests/main/popup-context-lookup.test.cjs tests/main/explanation-movement.test.cjs` 通过 27 项。`npm run typecheck`、变更文件 ESLint 和 Prettier 检查、`git diff --check` 及 `electron-vite build` 均通过。
- 在 macOS 原生 Electron 测试窗中对照设计稿，核对浅色中性和深色苔纸下的材质与排版、520 × 320 默认尺寸、360 × 300 最小尺寸长文本、加载和错误态。两种朗读按钮分别向真实 preload 传递单词和整句，并可各自取消。语音合成服务使用测试替身。
- 测试窗观察到构建前后相同的共享 KaTeX 字体内联警告。Windows Mica 的实窗效果未验证。
- 校准后，`node --test tests/main/selection-lookup.test.cjs`（7 项）、`electron-vite build`、样式和历史记录的 `prettier --check`、`git diff --check` 均通过。用设计稿与原生 macOS 同窗截图对照，确认浅色语境区的绿调更清晰，并核对了深色样式及原生 vibrancy。
