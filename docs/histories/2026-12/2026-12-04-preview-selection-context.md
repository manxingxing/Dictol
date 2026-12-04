# 补足 PDF 无范围选区的上下文读取

- 完成日期：2026-12-04
- 关联计划：[划词与悬停查词弹窗接入语境查词](../../exec-plans/active/2026-11-30-popup-context-lookup.md)（待客户端实机验收）

## 结果与改动

- 用户报告 Preview PDF 划词没有语境按钮，但光标取词可以通过 Accessibility 获取上下文。用系统 PDFKit 构造 PDF 选区后，确认文档能提供 `AXSelectedText`，但没有数字或文本标记选区范围。原选区路径只支持范围接口，会丢弃这种选区。
- `src/main/accessibility/selection-context.ts` 将捕获时的鼠标端点与可用选区位置传给原生接口。`native/accessibility/macos/src/accessibility.m` 在范围接口不可用时，读取实际选中文字，在同进程命中节点及相邻行内文本中匹配选区，用命中节点的字符框验证位置，保持 UTF-16 偏移和原选区换行。位置存在歧义或文字不匹配时省略上下文。
- `native/accessibility/macos/src/addon.mm` 校验可选坐标数组，接口声明及 README 同步更新。重建 macOS arm64 和 x64 预构建模块。
- 原生和主进程测试补充重复词、跨行空白、相邻节点短语、长前置兄弟文本、密码控件及坐标传递回归。
- 后续修订补足长文本节点支持。超过 8192 字符时复用原生位置定位获取上下文窗口，保留全局几何下标；长节点中仅匹配覆盖定位字符的选区候选，避免常用词预算问题。新增对应原生回归。
- 划词上下文新增只记录成功状态、失败类别和耗时的诊断日志，可区分来源/文本不匹配、只有选区文本、上下文缺失及超时，不输出 PDF 原文。

## 验证与剩余事项

- `npm run typecheck`、改动 TS/CJS 文件 ESLint 和 Prettier 检查、`git diff --check` 通过。
- `node --test tests/main/{popup-context-lookup,selection-toolbar-lifecycle,selection-lookup,ocr-routing}.test.cjs`，43 项通过。
- 使用 `clang -fobjc-arc -fblocks` 和 ApplicationServices、Foundation、AppKit、NaturalLanguage 框架编译运行 `tests/native/accessibility/macos/selection-context.m` 与 `ax-fallback.m`，均通过。
- `npm --prefix native/accessibility run build`、`node native/accessibility/build.mjs --target x86_64-apple-darwin` 通过。arm64 模块实际加载、可选坐标输入及非法参数拒绝验证通过。
- 当前终端无辅助功能权限，无法直接验证 Preview 的真实选区。需重启客户端以加载新原生模块，再验证目标 PDF、Chrome 和选区读取耗时；原执行计划保留 active。
- 用户后续反馈一份 PDF 可用、一份不可用。长节点限制是测试已确认并修正的代码缺口，但是否对应失败文档仍待原文件或实际诊断日志验证。
- 长节点修正后，用户确认实际使用明显改善。剩余失败文档仍需结合具体文件或诊断日志定位。
