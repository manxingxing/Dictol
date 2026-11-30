# Web 词典服务（Worker + 只读 SQLite + Mobile-First UI）

- 状态：completed
- 创建日期：2026-11-30

## 目标与范围

- 需求：将 Dictol 已导入的词典通过本地/局域网 HTTP Web 服务共享，供移动设备与桌面浏览器查词。支持可选「允许局域网访问」、可选访问密码保护、局域网二维码扫码直达、后台设置指定开放词典组；Web 端采用中性浅/深色配色、取消顶部词典切换器、以垂直平铺聚合释义 + 沉浸式搜索态 + 右下角词典目录抽屉为核心交互；Web 端不支持桌面端 TTS。
- 涉及范围：
  - 主进程与 Worker：`src/shared/web-server.ts`、`src/main/app-config.ts`、`src/main/db/drizzle.ts`、`src/main/resource-cache.ts`、`src/main/http-resource-response.ts`、`src/main/concatenated-entry.ts`、`src/main/entry-document.ts`、`src/main/web-server-app.ts`、`src/main/web-server-worker.ts`、`src/main/web-server-manager.ts`、`src/main/controller/web-server.ts`、`src/main/controller/dictionary.ts`、`src/main/app-runtime.ts`
  - 入口静态资源：`resources/web-entry.css`、`resources/web-entry.js`
  - Preload 与桌面设置页：`src/preload/index.ts`、`src/preload/index.d.ts`、`src/renderer/src/lib/qr-code.ts`、`src/renderer/src/hooks/use-web-server.ts`、`src/renderer/src/pages/settings/WebServerSettingsPage.tsx`、`src/renderer/src/pages/SettingsPage.tsx`、`src/renderer/src/routes/router.tsx`
  - 独立 Web 前端：`src/renderer/web.html`、`src/renderer/src/web/*`、`electron.vite.config.ts`
  - 测试：`tests/main/web-server.test.cjs`、`tests/main/qr-code.test.cjs`
- 验收标准：
  1. Web 服务运行在独立 Node `worker_threads` 线程内，使用 Hono + `@hono/node-server`，仅以只读模式打开 SQLite 读取词典组与词典元数据，实际查词与资源全部走 DIDX / MDX / MDD / Companion File。
  2. 导入或删除词典后在设置页提示需重启生效（删除词典前先通知 Worker 释放对应词典句柄避免 Windows 文件锁）；词典组增删成员或切换开放组无需重启即刻生效。
  3. 聚合文档正确重写外链/内联 CSS（含 PostCSS 作用域隔离）、图片、字体、`sound://` 内置音频（含 Range 206 分片）、`entry://` 词条跳转，且不暴露桌面端 TTS。
  4. 可选开启局域网访问（`127.0.0.1` vs `0.0.0.0`）、生成局域网二维码、启用访问密码保护（HttpOnly 会话 Cookie + 扫码自动登录）。
  5. Mobile-First Web UI 完整实现批准的中性浅/深色设计（首页历史、沉浸全屏搜索 + 滚动收起键盘、紧凑顶栏 + 同源 iframe 平铺聚合 + 右下角目录底抽屉 + 未命中建议 + 访问验证）。
  6. `npm run typecheck`、ESLint、`electron-vite build` 与新增单元测试全部通过。

## 步骤与进度

- [x] 创建执行计划并安装 `hono`、`@hono/node-server` 依赖
- [x] 扩展共享类型、配置存储、资源响应工具与 `concatenated-entry` / `entry-document` Web 重写管线
- [x] 实现只读 SQLite 打开方法、Hono Web App 与 `web-server-worker`
- [x] 实现主进程 `WebServerManager`、IPC 控制器、Preload、二维码生成器与桌面「设置 → Web 服务」页面
- [x] 实现独立 Mobile-First Web 前端与 `resources/web-entry.{css,js}`
- [x] 编写单元测试并完成类型检查、Lint、构建与归档

## 关键决策

- 前端技术栈：独立 Web 查词端复用项目现有的 **React 19 + shadcn/ui 组件体系（`@/components/ui/*`）+ `lucide-react` 图标**，以 Tailwind v4 中性配色（浅色/深色自动适配）构建 Mobile-First 界面。
- 后端技术栈：独立 Node `worker_threads` 内运行 **Hono (`hono` + `@hono/node-server`)**，通过 `electron.vite.config.ts` 的 `externalizeDeps.exclude` 直接打入 `web-server-worker.js` bundle。
- 采用方案 B：Worker 以 `readonly: true` 打开 WAL 模式 SQLite 读取词典组与词典元数据，同时在启动时固定物理词典目录白名单以满足「导入/删除需重启、词典组变更免重启」语义。
- 删除词典前由主进程向 Worker 发送 `release-dictionary` 关闭对应 `DidxIndex`/`Mdx`/`MddList` mmap 句柄，防止 Windows 删文件触发 `EBUSY`。
- Web UI 统一采用中性配色并自动跟随浅色/深色模式；Web 端不支持桌面端 TTS。

## 验证

- `npm run typecheck`：通过（`typecheck:node` 与 `typecheck:web` 均 0 错误）。
- `npx eslint <全部新增与修改文件>`：通过（0 错误、0 警告）。
- `node --test tests/main/web-server.test.cjs tests/main/qr-code.test.cjs tests/main/ocr-settings.test.cjs tests/main/sandboxed-preloads.test.mjs`：10/10 通过（含 Hono 鉴权、QR 自动登录重定向、只读 SQLite 与词典组热更新、启动快照白名单、Companion File 覆盖 MDD、CSS 作用域重写、Range 206/416、路径穿越拦截、释放句柄、QR Reed-Solomon 零校验子验证）。
- `npx electron-vite build`：通过，生成 `out/main/web-server-worker.js`（138 kB）与 `out/renderer/web.html` + `assets/web-*.js`（46.6 kB）。
- 编译产物 `out/main/web-server-worker.js` 真实 `worker_threads.Worker` 生命周期冒烟测试（`started` → `update-config` → `release-dictionary` → `ack` → `stop` → `stopped`）：通过。
- 未验证项：尚未在真实 iOS Safari / Android Chrome 手机端及 Windows 实机上测试局域网防火墙、扫码访问与复杂真实 MDX 词典脚本。
