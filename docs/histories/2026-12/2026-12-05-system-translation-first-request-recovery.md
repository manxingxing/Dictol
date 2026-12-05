# 修复系统翻译首次未就绪时直接报错

- 完成日期：2026-12-05
- 关联计划：[首次请求恢复](../../exec-plans/completed/2026-12/2026-12-05-system-translation-first-request-recovery.md)

## 结果与改动

- 上次修复移除了 macOS 26 起的预检，但翻译会话一旦返回 `.notInstalled`，应用仍立即结束请求。截图中的英文段落能稳定识别为英语，用户确认相同文字再次提交会成功。
- 故障现场的系统日志显示，`translationd` 空闲退出后的新进程在首次请求中报告语言资产未就绪，约 120 毫秒后英语和简体中文的资产状态转绿。再次请求使用本地资产完成翻译。
- 系统翻译 helper 对语言包未就绪返回 `language-pack-unavailable`。共享系统适配器收到该错误后短暂等待，最多启动两次新的 helper。取消请求可结束等待，持续未就绪时仍显示管理语言提示。
- 重新构建 arm64 和 x64 预编译 helper，并暂存本机 arm64 运行文件。

## 验证与剩余事项

- `node --test tests/main/system-translation.test.cjs tests/main/translation-language.test.cjs` 的 7 项测试通过。两种架构的构建、`npm run system-translation:stage`、`npm run typecheck`、相关 ESLint、Prettier 和 `git diff --check` 均通过。
- macOS 27.2.1 的翻译弹窗 IPC 用截图中的 Vision 段落完成英译中。模拟首轮未就绪后，同一请求通过真实 helper 取得译文。持续缺包、不支持的语言对和 Rosetta 下的 x64 helper 均已检查。
- 用系统日志核对了本次真实冷启动故障的时间线。验证探针未主动复现冷启动，macOS 15 实机未验证。
