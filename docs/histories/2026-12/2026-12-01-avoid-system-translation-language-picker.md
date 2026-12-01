# 减少系统翻译语言选择弹窗闪现

- 完成日期：2026-12-01

## 结果与改动

- 根因：源语言为「自动」时，`native/system-translation/main.swift` 的 `detectSourceLanguage` 未对 `NLLanguageRecognizer` 设置 `languageConstraints`，短文本（如 `ok`、`API`、`hello world`、`API 调用`）的概率会被无关语言稀释到 0.4 以下，导致频繁回退传 `nil` 给 `.translationTask`。而 Apple Translation 收到 `source: nil` 后会在内部拉起语言选择 UI，识别出语言后又自动收起，表现为弹窗一闪而过。
- 改为折中方案：
  - 通过 `languageConstraints` 将识别范围限定在应用支持的语言内（简繁中文合并计分），减少无谓的 `nil` 回退；
  - 保留 `>= 0.4` 的置信度阈值，且把握不足、无法识别或识别结果等于目标语言时仍返回 `nil`，保留 `.translationTask` 自身的语言识别和必要时的系统弹窗能力。
- 重新构建了 `prebuilds/darwin-arm64` 与 `prebuilds/darwin-x64` 的 helper，并同步到 `resources/system-translation`。

## 验证与剩余事项

- `node scripts/build-system-translation.mjs`（arm64、x64）构建及 `npm run system-translation:stage` 均通过。
- 本地 Swift 样本测试：`ok`（0.58）、`API`（0.91）、`hello world`（0.91）、`API 调用`（0.91）均高置信度识别为 `en`；纯中文且目标语言为 `zh` 时返回 `nil`；`123`、`😀` 返回 `nil` 交由系统处理。
- 沙箱内无法连接系统翻译 XPC 服务，实际翻译与弹窗闪现频率下降仍需在真机运行环境验证。
- 对于真正置信度低于 0.4 或识别结果等于目标语言的文本，仍会传 `source: nil`，此时系统内部行为仍可能短暂闪现语言选择 UI。
