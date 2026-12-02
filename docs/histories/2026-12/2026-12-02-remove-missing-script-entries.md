# 删除指向缺失文件的 npm scripts

- 完成日期：2026-12-02

## 结果与改动

- 从 `package.json` 删除 `dictionary-note-fts:rebuild` 和 `adblock:prepare`，对应的 `.mjs` 文件已不存在。
- 搜索确认没有其他调用需要迁移；保留其余命令和工作区已有改动。

## 验证与剩余事项

- 使用 Node 解析 `package.json` 并检查两个入口已移除、其余 npm scripts 指向的本地脚本均存在。
- `prettier --check package.json` 和 `git diff --check` 通过。
- 仅删除失效命令入口，未重新编译或打包应用。
