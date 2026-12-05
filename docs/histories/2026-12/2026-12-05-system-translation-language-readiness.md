# 修复系统翻译首次请求误报语言包未就绪

- 完成日期：2026-12-05

## 结果与改动

- 原生 helper 原先收到 `.supported` 就结束请求，无法让实际翻译会话确认语言包是否可用。macOS 26 起直接使用 `TranslationSession(installedSource:target:)` 翻译，根据会话的错误类型区分语言包未就绪与语言对不受支持。该会话不会请求下载。
- macOS 15 的 SwiftUI 会话需要先确认语言包就绪。首次查询为 `.supported` 时在当前请求内短暂等待并复查一次，再决定是否提示用户检查语言包。
- 更新 arm64 和 x64 预编译 helper，并同步本机的 arm64 运行文件。

## 验证与剩余事项

- `npm run system-translation:build -- --arch arm64`、`npm run system-translation:build -- --arch x64` 和 `npm run system-translation:stage` 均通过，暂存的 arm64 helper 与预编译文件一致。
- `node --test tests/main/translation-language.test.cjs` 的 3 项测试通过。
- macOS 27.2.1 上通过应用翻译服务验证两次英文自动识别并译为中文、中文自动识别并译为英文、法语包未就绪。原生 helper 验证了不支持的语言对，x64 helper 在 Rosetta 下也成功译出中文。
- 本机未复现原先的首次误报。macOS 15 实机和翻译弹窗的端到端交互未验证。
