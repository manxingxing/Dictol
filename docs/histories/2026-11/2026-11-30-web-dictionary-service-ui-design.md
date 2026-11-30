# 设计 Web 词典服务 UI 原型

- 完成日期：2026-11-30

## 结果与改动

- 遵循 `opendesign/design-systems/dictol-editorial-product/` 视觉与语调规范，新增交互式设计稿 [index.html](../../../opendesign/mockups/web-dictionary-service/index.html) 与设计说明 [design-notes.md](../../../opendesign/mockups/web-dictionary-service/design-notes.md)，并在 [manifest.json](../../../opendesign/manifest.json) 中注册。
- 覆盖移动端优先的 Web 查词端五种状态（访问验证、首页与本地历史、沉浸全屏搜索态、垂直平铺聚合释义 + 右下角轻量词典目录底部抽屉、未命中相近拼写建议），并同步给出桌面端「设置 → Web 服务」面板（启停、端口、局域网开关、二维码、开放词典组、可选访问密码）。
- 明确 Web 端统一采用中性配色并适配浅色/深色模式（不提供多套颜色主题），不提供词典组筛选器，不支持调用桌面端配置的 TTS，仅保留词典自带 `sound://` 音频与 `entry://` 词条跳转。
- 使用 headless Chrome 导出全套 2x 高清设计图至 `opendesign/mockups/web-dictionary-service/exports/`。

## 验证与剩余事项

- 已通过脚本校验 `opendesign/manifest.json`、相对资源路径与内联原型脚本语法。
- 尚未在浏览器中人工实测视觉细节；待确认设计稿后再建档实施主进程 HTTP 服务、桌面端设置页与 Web 前端。
