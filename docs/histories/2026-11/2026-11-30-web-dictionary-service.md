# 实现 Web 词典共享服务（Worker + Hono + Mobile-First UI）

- 完成日期：2026-11-30
- 执行计划：[2026-11-30-web-dictionary-service.md](../../exec-plans/completed/2026-11/2026-11-30-web-dictionary-service.md)

## 结果与改动

- **后端 Worker 与只读 SQLite**：新增 `src/main/web-server-app.ts`、`src/main/web-server-worker.ts`、`src/main/web-server-manager.ts`、`src/main/controller/web-server.ts` 及 `openReadonlyDrizzleDB`，基于 Hono + `@hono/node-server` 在独立 `worker_threads` 中提供 `/api/auth/*`、`/api/info`、`/api/search`、`/api/lookup`、`/api/aggregate`、`/api/assets/*` 与 `/api/dict/:id/*`；通过启动快照控制导入/删除需重启生效，通过只读 SQLite 实现词典组成员增删免重启热生效；删除词典前先通知 Worker 释放对应词典 mmap 句柄。
- **词典资源重写与入口资产**：扩展 `src/main/concatenated-entry.ts`（支持 `target: 'web'`，且仅在 `target === 'web'` 下将外联/内联样式与元素 `style` 属性中的视口高度单位 `vh/dvh/svh/lvh/vb/vmin/vmax` 改写为基于父窗口真实视口高度的 `var(--dictol-vh, 8px)`，并为 `.css` 附加 `?dictol-aggregate=1&v=2`，保持桌面 Electron 视图零影响）与 `src/main/entry-document.ts`（新增 `createWebEntryDocument`，显式补齐 `<!DOCTYPE html>` 确保 Standards Mode，并为 `/api/assets/*` 附带基于内容哈希的 `?v=` 版本参数），抽取共享 `src/main/http-resource-response.ts`（含 MIME 与 HTTP Range 206/416）并解耦 `src/main/resource-cache.ts` 对 Electron 的依赖；Web 模式下 `/api/dict/:id/*` 的所有 `text/css` 资源统一经由 Web 作用域与视口单位重写；新增 `resources/web-entry.css` 与 `resources/web-entry.js` 处理内置 `sound://` 播放、`entry://` 词条跳转、卡片折叠、跟随系统深浅色、`--dictol-vh` 同步及带自增长循环熔断保护的 `ResizeObserver` 高度与卡片坐标上报，明确禁用桌面端 TTS。
- **桌面端设置页与二维码**：新增 `src/shared/web-server.ts`、`src/renderer/src/lib/qr-code.ts`（纯 TS ISO/IEC 18004 二维码生成）、`src/renderer/src/hooks/use-web-server.ts`（TanStack Query/Mutation）及 `src/renderer/src/pages/settings/WebServerSettingsPage.tsx`，支持服务启停/重启、端口配置、允许局域网访问、局域网二维码、开放词典组配置与可选访问密码保护。
- **Mobile-First Web 前端**：在 `electron.vite.config.ts` 新增 `src/renderer/web.html` 入口（通过 `src/renderer/public/favicon.png` 与 `favicon.ico` 提供站点与主屏图标），采用 React + shadcn/ui（`Button`/`Input`/`Label`/`Drawer`）+ `lucide-react` 实现跟随系统浅/深色的中性查词界面（首页本地历史、全屏沉浸搜索 + 滚动自动收起键盘、吸顶紧凑顶栏 + 外层 `window` 主滚动与高度自适应同源 iframe 垂直平铺聚合、右下角轻量词典目录底抽屉、未命中相近拼写建议、访问密码验证页）；候选词与拼写建议列表不展示命中词典数量，`/api/search` 仅返回 `word` / `normalizedWord`。

## 验证与剩余事项

- 已通过 `npm run typecheck`、变更文件 ESLint（0 error / 0 warning）、`node --test tests/main/web-server.test.cjs tests/main/qr-code.test.cjs tests/main/ocr-settings.test.cjs tests/main/sandboxed-preloads.test.mjs`（10/10）、`npx electron-vite build` 及编译产物 `out/main/web-server-worker.js` Worker 生命周期冒烟测试。
- 已在真实 iPhone Safari 与桌面端 Chrome 实测通过（含全屏外层滚动、复杂 MDX 词典聚合渲染与目录联动）；Android 与 Windows 局域网防火墙环境下实测待补。
