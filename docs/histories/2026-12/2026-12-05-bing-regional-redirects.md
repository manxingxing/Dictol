# 修复 Bing 在线翻译的地区重定向

- 完成日期：2026-12-05

## 结果与改动

- Bing 网页版原先固定向国际域名初始化和提交翻译并拒绝所有重定向。线路切换时，缓存的会话也可能仍指向切换前的域名。
- 使用 Electron 的 Chromium 网络栈处理两步请求。初始化只跟随 Bing HTTPS 域名内的重定向，翻译 POST 发往取得会话的域名。已有会话的 POST 收到 Bing 重定向时，先重新建立会话，再提交一次翻译。

## 验证与剩余事项

- `node --test tests/main/bing-web.test.mjs tests/main/electron-online-services.test.mjs` 通过，覆盖地区跳转、线路切换后的会话重建、205 会话刷新、表单原文和非 Bing 跳转拦截。
- `npm run typecheck`、改动文件的 ESLint 和 Prettier 检查、`git diff --check` 均通过。
- 独立 Electron 探针在直连模式和 Bing 地区入口实际返回 301 的路径上均完成了 371 字示例的中译英。本机系统代理模式对该 URL 也解析为直连，用户的代理出口和直连出口差异通过本地回归模拟。
