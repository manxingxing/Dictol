# 将 ELD 语言检测收敛到主进程

- 完成日期：2026-12-06

## 结果与改动

- 将纯工具函数 `defaultSecondaryTargetLanguage` 移至 [src/shared/translation.ts](../../../src/shared/translation.ts)，删除原共享模块 `src/shared/translation-language.ts`，将基于 `eld/medium` 的语种检测与目标语言解析迁移为主进程专属模块 [src/main/translation/language.ts](../../../src/main/translation/language.ts)。
- 主进程新增自动目标语言解析链路：
  - [src/main/translation/service.ts](../../../src/main/translation/service.ts)：新增 `resolveTargetLanguage(text)`，读取已保存的主/第二目标语言完成解析。
  - [src/main/controller/translation.ts](../../../src/main/controller/translation.ts)：新增 `translation:resolve-target-language` IPC，在输入端校验调用方窗口与文本合法性，非法输入直接抛错。
  - [src/main/action/translation.ts](../../../src/main/action/translation.ts)：划词翻译打开弹窗时，在 `selection-translation:update` payload 中直接附带主进程算好的 `targetLanguage`，减少一次初始 IPC 往返。
  - 更新 [src/main/app-config.ts](../../../src/main/app-config.ts)、[src/main/translation/system.ts](../../../src/main/translation/system.ts)、[src/main/action/replace-editable-selection.ts](../../../src/main/action/replace-editable-selection.ts) 的模块引用。
- 预加载与渲染进程收敛：
  - [src/preload/index.ts](../../../src/preload/index.ts)、[src/preload/index.d.ts](../../../src/preload/index.d.ts)、[src/preload/selection-translation.ts](../../../src/preload/selection-translation.ts)、[src/renderer/src/selection-translation/main.tsx](../../../src/renderer/src/selection-translation/main.tsx)：暴露 `resolveTargetLanguage` IPC 方法。
  - [src/renderer/src/pages/TranslationPage.tsx](../../../src/renderer/src/pages/TranslationPage.tsx) 与 [src/renderer/src/selection-translation/SelectionTranslationWorkbench.tsx](../../../src/renderer/src/selection-translation/SelectionTranslationWorkbench.tsx)：移除前端对 `eld` 的引用，改为使用 TanStack Query `useMutation` 调用主进程 `resolveTargetLanguage`（划词弹窗首屏直接使用 payload 中的 `targetLanguage`），并加版本号保护防异步竞态。
- 更新 [tests/main/translation-language.test.cjs](../../../tests/main/translation-language.test.cjs)：更新主进程模块路径，并补充 `TranslationService.resolveTargetLanguage` 与 `TranslationController` IPC 权限/输入校验测试。

## 验证与剩余事项

- `node --test tests/main/translation-language.test.cjs tests/main/system-translation.test.cjs tests/main/replace-editable-selection.test.cjs tests/main/sandboxed-preloads.test.mjs`：16/16 通过。
- `npx eslint`（所有改动文件）：0 error，0 warning。
- `npm run build`（含 `typecheck:node`、`typecheck:web`、`electron-vite build`）：通过。
- 构建产物检查：`grep -rlE "ngramsData|setLanguageSubset|No database loaded, use load" out/main/ out/preload/ out/renderer/` 仅命中 `out/main/index.js`，确认主窗口与划词翻译弹窗渲染进程及 preload 均不再打包或加载 `eld`。
- 未验证项：尚未启动桌面端 UI 手动点击主窗口翻译页和划词翻译弹窗做端到端交互验证。
