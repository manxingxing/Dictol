# 展开 macOS 标题节点的上下文

- 完成日期：2026-12-05

## 结果与改动

- `append_inline_text` 将 `AXHeading` 作为容器，按 `AXChildren` 的顺序拼接标题内相邻的文本。此前标题被当作边界，其子节点未参与拼接。
- 扩展原生选区回归测试，覆盖跨标题内相邻文本节点的选区及 UTF-16 偏移。重建 macOS arm64 和 x64 预构建模块。

## 验证与剩余事项

- 用 `clang -fobjc-arc -fblocks` 编译运行 `selection-context.m` 和 `ax-fallback.m`，均通过。新增标题断言在修复前失败、修复后通过。
- `npm --prefix native/accessibility run build`、`node native/accessibility/build.mjs --target x86_64-apple-darwin` 和 `git diff --check` 通过。arm64 模块通过 Node.js 加载检查。
- 仍需在客户端的真实标题上验证，x64 模块已编译但未运行。
