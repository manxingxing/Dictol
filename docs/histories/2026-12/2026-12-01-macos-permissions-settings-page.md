# 抽取 macOS 权限为独立设置页

- 完成日期：2026-12-01

## 结果与改动

- 新增 `src/renderer/src/pages/settings/MacosPermissionsSettingsPage.tsx`，承接原取词设置页中的辅助功能、输入监控、屏幕录制权限状态与跳转配置，并在非 macOS 平台访问时重定向至 `/settings/appearance`。
- 在 `src/renderer/src/hooks/use-word-capture-shortcuts.ts` 中新增 `useRequestWordCaptureAccess`、`useOpenInputMonitoringSettings`、`useOpenScreenCaptureSettings` 三个 TanStack Query mutation hooks。
- 从 `src/renderer/src/pages/settings/WordCaptureSettingsPage.tsx` 中移除 macOS 权限区块及对应本地状态。
- 在 `src/renderer/src/pages/SettingsPage.tsx` 中新增仅在 `darwin` 平台显示的「macOS 权限」导航项，并在 `src/renderer/src/routes/router.tsx` 注册 `/settings/permissions` 路由。
- 更新 `src/renderer/src/layouts/AppLayout.tsx`，macOS 收到 `permission-required` 事件时跳转到 `/settings/permissions`。
- 新增 `tests/main/macos-permissions-settings.test.mjs` 验证平台过滤与页面渲染。

## 验证与剩余事项

- `node --test tests/main/macos-permissions-settings.test.mjs tests/main/ocr-settings-navigation.test.cjs`：3/3 通过。
- `npm run typecheck`：通过。
- `npx eslint`（针对本次全部改动文件）：0 errors, 0 warnings。
- 未启动 Electron 实机界面做交互点击验证，建议在 macOS 本地启动应用后确认侧边栏展示及权限按钮跳转。
