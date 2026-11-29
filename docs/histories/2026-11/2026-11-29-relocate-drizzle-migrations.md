# 迁移 Drizzle 资源目录

- 完成日期：2026-11-29
- 关联计划：[迁移 Drizzle 资源目录](../../exec-plans/completed/2026-11/2026-11-29-relocate-drizzle-migrations.md)

## 结果与改动

- 将 17 条迁移 SQL 和全部 Drizzle 元数据移到 `resources/db/migrations/`，保留文件内容和迁移顺序。
- `npm run db:generate` 使用根目录的 `drizzle.config.ts`，将迁移写入 `resources/db/migrations/`。Electron 启动和 DIDX 导入示例使用该路径，打包通过 `resources/**` 收录迁移文件。

## 验证与剩余事项

- 通过文件逐字节对比、迁移生成、临时数据库首次启动与旧库迁移、`app.asar` 加载、三套打包规则匹配、类型检查及改动文件的格式检查。
- 未构建完整的 macOS 和 Windows 安装包。
