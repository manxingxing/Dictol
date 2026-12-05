# 缩小单个拉丁词的语言识别范围

- 完成日期：2026-12-06

## 结果与改动

- ELD 2.1.1 的全语种模型把 `barcodes` 判为加泰罗尼亚语，分差又超过应用的置信判定阈值，导致中英偏好无法参与排序。
- 共享检测逻辑使用 `eld.newInstance()` 创建单词检测实例，并通过 `setLanguageSubset()` 将候选限定为应用支持的英语、法语和德语。带标点的单词同样适用。其他文本由全语种实例识别。
- 保留静态导入的 `eld/medium`。本次样本在 `medium` 和 `large` 的语言子集上得到相同的 `barcodes` 候选及分数。

## 验证

- `node --test tests/main/translation-language.test.cjs tests/main/system-translation.test.cjs` 的 8 项测试通过，覆盖英文单词、法语和德语单词、非预设语言的完整句子及自动目标语言。
- `npm run typecheck`、相关 ESLint 和 Prettier 检查、`git diff --check` 均通过。
- 通过 macOS 系统翻译适配器与真实 helper 验证，`barcodes` 和 `“barcodes!”` 自动识别为英语并返回中文译文。
