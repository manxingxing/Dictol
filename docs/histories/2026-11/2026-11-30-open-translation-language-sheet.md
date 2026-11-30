# 直达 macOS 翻译语言弹窗

- 完成日期为 2026-11-30。

## 结果与改动

- 「管理语言」原先使用的链接只打开「语言与地区」。在 `src/main/controller/translation.ts` 的链接末尾加上 `?translation`，让按钮直达「翻译语言」弹窗。

## 验证

- `npm run typecheck:node`、`./node_modules/.bin/eslint src/main/controller/translation.ts` 和 `git diff --check` 通过。
- 用户已完成「管理语言」直达 macOS「翻译语言」弹窗的实机验证。
- 其他 macOS 版本的兼容性尚未确认。
