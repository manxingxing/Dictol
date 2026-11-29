# 迁移 Drizzle 资源目录

- 状态：completed
- 创建日期：2026-11-29

## 目标与范围

- 需求：将根目录的 `drizzle/` 移到 `resources/db/migrations/`，更新 Drizzle Kit 的输出目录和相关引用。
- 涉及范围：迁移 SQL、`meta/`、生成命令、Electron 启动路径、打包规则和开发文档。
- 验收标准：迁移文件的名称和内容完整保留，原有生成命令继续可用，应用默认从新目录加载迁移，通用、Windows 和 macOS 打包规则均包含迁移文件。

## 步骤与进度

- [x] 搬移迁移目录，更新生成配置、运行时路径、打包规则和文档示例。
- [x] 核对搬移前后的文件内容，验证迁移生成、全新数据库和已有迁移记录的升级行为，以及打包资源匹配。
- [x] 记录验证结果，归档计划并新增变更历史。

## 关键决策

- `npm run db:generate` 读取根目录的 `drizzle.config.ts`，将生成的迁移写入 `resources/db/migrations/`。
- 沿用已有的 `resources/**` 打包规则和 `DICTOL_MIGRATIONS_PATH` 覆盖。用户数据库路径、迁移内容及执行顺序保持原样，已发布版本可以沿用数据库中的迁移记录。

## 验证

- 逐字节比较 Git 中的旧目录与新目录，34 个文件完全一致。
- 在临时副本运行 `npm run db:generate`，现有 schema 无差异。增加临时测试表后执行 `npm run db:generate -- --name=migration-location-smoke`，SQL、快照和迁移日志均写入新目录。
- 用本地 macOS arm64 Electron 和临时 SQLite 数据库验证启动。新库执行全部 17 条迁移。旧目录建库后切换到 `app.asar` 中的新路径，应用只补跑最后一条迁移并保留旧数据，重复启动跳过已执行迁移。环境变量覆盖也通过验证。
- 使用 electron-builder 的文件匹配器检查通用、Windows 和 macOS 规则，确认迁移资源均被包含，打包产物中可以通过 `app.asar` 访问解包资源。未构建完整的 macOS 和 Windows 安装包。
- `npm run typecheck`、改动配置和源码的 Prettier 检查、改动 TypeScript 文件的 ESLint 检查与 `git diff --check` 通过。
