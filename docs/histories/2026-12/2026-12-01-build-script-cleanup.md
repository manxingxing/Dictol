# 统一构建阶段并清理六个旧入口

- 记录日期：2026-12-02
- 关联计划：[构建脚本清理](../../exec-plans/active/2026-12-01-build-script-cleanup.md)（Windows 打包已验收，macOS 真机验收待完成，保持 active）

## 结果与改动

- `package.json` 删除 `native:build:win-x64`、`adblock:build:win-x64`、`native:sign:win-x64`、`windows:sign-artifacts`、`win:signing:check`、`build:unpack`；`build` 仅做类型检查与应用代码构建。
- `scripts/build-application.mjs` 和 `scripts/build-target.mjs` 统一目标、参数校验与构建编排；`build-win.mjs`、`build-mac.mjs`、`build-electron.mjs` 共用完整及分步打包流程，支持 `--dir`，保留 builder 参数透传。
- `scripts/build-native-dependencies.mjs` 统一所有原生依赖，移除编译阶段对发布签名的依赖。`scripts/build-native.mjs`、`scripts/build-adblock.mjs`、`native/mdict/build.mjs`、`native/accessibility/build.mjs`、`native/ocr/build.mjs` 删除 Windows 交叉编译逻辑，使用 Node CLI 调用 Windows 工具。保留 macOS 完整跨架构构建后的宿主 adblock 恢复。
- 删除 `scripts/check-windows-signing.mjs`、`scripts/package-unpacked.mjs` 和三个 `scripts/sign-windows-*.mjs`。签名配置仍由 `windows-signing-config.mjs` 校验，正式签名在 electron-builder 打包阶段完成。
- 修复 `scripts/stage-sharp-native.mjs` 的既有冲突标记；保留原有打包裁剪、模块校验与签名配置。
- `.gitignore` 放行 `tests/build/`，新增构建流程回归测试。更新 `README.md`、`docs/building.md`、`native/ocr/README.md`。
- 根因是完整和分步构建各自编排、同一脚本维护多个平台别名，以及 macOS 交叉编译 Windows 遗留的独立签名流程。

## 验证与剩余事项

- `npm run build` 通过；构建流程回归测试 22 项全部通过；变更脚本的 ESLint、13 个 JavaScript 文件语法检查、Prettier 与 git diff --check 均通过。
- 四个 Windows Rust 模块完成 release 编译，新 mdict、accessibility、OCR、adblock 二进制加载及关键导出检查通过，但预构建替换或旧文件清理受 `EPERM`/`EBUSY` 阻塞，原生依赖完整命令尚未成功结束。
- Windows OCR 测试 2 项通过、5 项跳过。`native:test` 实际运行 0 项，因原有 MDict 测试目录缺失，不计为功能测试通过。
- 当前未配置签名密码，完整与分步打包均按预期在开始构建前拒绝；真实签名、目录与安装包验证，以及 macOS 两架构真实编译和打包仍待完成。
- 未重置或暂存用户改动，原预构建未被替换，类型声明差异与原状一致。adblock 原文件已从 `.previous` 恢复并验证哈希；忽略目录的 accessibility 中间二进制保留为本次编译结果。临时备份跨调用失效的处理及剩余验收步骤见执行计划。

## Windows 安装包验收补充（2026-12-02）

- 用户退出占用原生模块的应用后，npm run build:win -- --publish never 完整通过，包含全部原生依赖、类型检查、应用构建、裁剪校验、应用与 NSIS 安装和卸载程序签名。密码仅用于当前构建进程，没有持久保存。
- 生成 [dictol-0.4.4-x64-setup.exe](../../../dist/dictol-0.4.4-x64-setup.exe)，134451072 字节（128.22 MiB），未发布。
- 安装包 SHA-256：A491055729B1F5BF6B5E1A2DC6DF210586A5AAD575B3218EA219281B62F6ED18。
- 安装包和应用目录中 19 个 EXE/DLL/NODE 的 Authenticode 状态均为 Valid，安装包带时间戳。自签名证书的信任状态以目标机器为准，未修改系统证书信任。
- 打包后的 Electron 44.9.3 成功加载全部 7 个 Windows x64 原生模块；app.asar 内版本为 0.4.4，未包含 .env 或 PFX/P12 路径。latest.yml 的版本和 SHA-512 与最终安装包一致。
- 原产物备份保留于 Git 忽略的 tests/.win-build-backup-BaSFzV。本次新原生产物保留；已知失败构建的临时文件已清理。
- 尚未实际安装或试用应用界面，macOS 真机验收继续保留为后续工作。
