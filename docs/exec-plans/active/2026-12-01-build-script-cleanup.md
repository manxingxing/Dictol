# 统一原生依赖与应用打包流程，清理六个构建命令

- 状态：active
- 创建日期：2026-12-01
- 执行授权：用户已于 2026-12-02 同意按照计划实施。

## 目标与范围

- 需求：Windows 改为在 Windows 本机编译；让 Windows x64、macOS x64、macOS arm64 使用相同的阶段划分，清理重复或绕过统一流程的 npm scripts。
- 涉及范围：根目录 `package.json`、`scripts/` 中的构建和签名入口、必要的原生子项目构建脚本、相关打包钩子、构建文档及构建流程测试。
- 约束：保留工作区已有改动，不重置暂存区，不覆盖已有原生二进制或类型声明改动；不读取 `.env`、证书内容或私有凭据，不提交这些文件。不改业务代码、数据库和无关 npm scripts。
- 本次不重命名 `native:build`，不引入 Windows ARM64 或新的发布签名体系。

### 统一后的五个阶段

1. 编译原生依赖：项目维护的 Node 原生模块、adblock，以及 macOS 系统翻译 helper。此阶段不要求发布签名证书。
2. 应用代码构建：类型检查和 electron-vite 构建。
3. 组装与校验：准备 Electron、第三方原生依赖和资源，暂存系统翻译 helper，裁剪非目标平台或架构文件，检查模块是否齐全及架构是否正确。
4. 应用签名：Windows 使用证书和 electron-builder 的签名流程；macOS 延续现有 ad-hoc 签名与验证，不引入 Developer ID 签名或公证。
5. 分发产物：生成安装包或配置的分发文件；Windows 安装、卸载程序签名完成后生成更新元数据，不在最终产物生成后补签。

符号剥离由原生编译配置控制；阶段 3 的裁剪是删除不需要的文件，不新增打包阶段的二进制 `strip` 操作。macOS 原生模块构建中已有的本地 ad-hoc 签名可以保留。

### 三个目标的命令边界

| 范围 | Windows x64 | macOS x64 | macOS arm64 |
| --- | --- | --- | --- |
| 阶段 1 | `build:native:win:x64` | `build:native:mac:x64` | `build:native:mac:arm64` |
| 阶段 2～5 | `build:electron -- --platform win --arch x64` | `build:electron -- --platform mac --arch x64` | `build:electron -- --platform mac --arch arm64` |
| 阶段 1～5 | `build:win` | `build:mac` | `build:mac-arm64` |

表中命令通过 `npm run` 执行。保留带显式平台、架构参数的通用 `build:native` 入口。`build` 调整为仅执行阶段 2，完整构建与分步打包复用同一阶段实现。

### 清理的六个 scripts

| 删除的入口 | 替代方式 |
| --- | --- |
| `native:build:win-x64` | 内部调用 `native:build -- --target x86_64-pc-windows-msvc`；完整原生依赖使用 `build:native:win:x64` |
| `adblock:build:win-x64` | 原生依赖阶段调用 `adblock:build -- --target x86_64-pc-windows-msvc` |
| `native:sign:win-x64` | 阶段 4 由 electron-builder 签名打包后的原生模块 |
| `windows:sign-artifacts` | 在打包过程中完成应用和安装包签名，取消事后补签 |
| `win:signing:check` | 将签名配置检查并入 Windows 打包入口，保留统一的配置校验能力 |
| `build:unpack` | 完整构建及 `build:electron` 支持 `--dir`，复用阶段 1～4 或阶段 2～4 |

保留 `native:build`、`adblock:build`、`system-translation:build`、`system-translation:stage`，用于内部阶段调用及单独调试。保留开发、检查、测试、安装依赖和数据处理等其他命令。

### 验收标准

- 六个旧入口从 `package.json` 删除，运行脚本和当前使用文档不再依赖它们；历史记录保留原样。
- 三个完整构建入口均调用统一的原生依赖阶段和应用打包阶段；每次调用原生构建，允许编译器使用缓存。
- Windows 原生依赖构建包含 mdict、accessibility、OCR 和 adblock；macOS 两种架构另含 macOS 面板和系统翻译 helper。
- 原生依赖构建无需发布签名配置；Windows 打包缺少签名配置时在构建应用前明确失败。
- `build:electron` 复用已有原生依赖，不调用原生编译；`build` 仅执行类型检查和应用代码构建。
- 完整构建及分步打包均支持 `--dir`，目录产物仍执行裁剪、校验和签名，不生成安装包。
- Windows 入口只允许 Windows 本机构建，移除相关交叉编译及 `osslsigncode` 调用；保留 macOS 在本机构建两种架构的能力。
- 现有打包校验不被弱化，Windows 的 EXE、DLL、NODE 与安装包签名、macOS 的 ad-hoc 签名流程得到保留。
- 验证结果区分命令编排测试、真实编译和真实签名；没有运行的平台验收明确列为剩余项，不以模拟结果代替。

## 步骤与进度

- [x] 只读梳理现有命令、调用关系、签名配置和打包钩子。
- [x] 编写本计划，明确范围及验收标准。
- [x] 用户同意本计划，解除实施等待状态。
- [x] 更新命令与阶段实现：删除六个入口并替换调用；让 `build` 仅做阶段 2；完整构建复用原生依赖与应用打包阶段，避免重复维护步骤。
- [x] 统一原生依赖构建：两个 macOS 目标保留已有组件；Windows 直接调用底层通用命令，不再检查发布签名或单独签名原生模块。
- [x] 调整 Windows 本机调用：复用 `run-npm.mjs` 处理 npm 调用；删除 Windows 交叉编译分支及相关临时 LLVM 工具逻辑，核查原生子项目入口和带空格路径的执行。
- [x] 整理打包与签名：加入 `--dir`，保留既有完整入口的必要参数透传；统一签名配置检查，删除旧的独立签名、交叉签名和 unpack 脚本。
- [x] 解决 `stage-sharp-native.mjs` 已有冲突标记，保留其依赖暂存逻辑；整理打包钩子职责，确保裁剪和校验先于签名，不做无关重构。
- [x] 更新 `docs/building.md` 和 README 的命令说明；补充需要的流程回归测试，全部放在 `tests/`。
- [x] 执行可用环境下的验证，记录实际结果和未完成的真实验收项；检查最终 diff，确认没有覆盖用户原有受版本控制的改动。
- [ ] 达到验收条件后归档计划，并按历史规则记录实际交付；未完成验收则保持 active 并写明后续步骤。

## 关键决策

- 2026-12-01 仅编写计划；2026-12-02 用户明确批准后开始实施。
- 问题根因是完整构建和分步构建分别编排，以及 macOS 交叉编译 Windows 时引入的独立签名和工具链逻辑。清理时替换调用关系，而不是只删除 npm 别名。
- Windows 使用现有 electron-builder 签名配置，保留 `.dll`、`.node` 扩展及强制签名；校验密码变量兼容性与证书路径的逻辑继续集中在 `windows-signing-config.mjs`。
- 不再维护原生模块的独立签名清单，避免旧清单遗漏 accessibility、sharp 等模块，并避免签名源工作区依赖。
- `--dir` 与安装包打包共用组装、校验和签名步骤；不能通过关闭签名实现目录打包。
- adblock 当前写入共享的 `node_modules/adblock-rs/js/index.node`。分步构建时必须在编译目标原生依赖后打包对应目标，不能混用两个架构；保留 macOS 完整跨架构打包在成功或失败后恢复宿主 adblock 的现有行为。本次不引入新的多架构缓存布局。
- 工作区开始时已有构建脚本、文档、electron-builder 配置、原生二进制和类型声明的暂存或未暂存改动。实施以当前工作区为基线，不重置、不重新暂存这些已有改动。
- 当前 `scripts/stage-sharp-native.mjs` 第 2～5 行包含 stash 冲突标记，是实际打包前必须解决的语法阻塞。只在用户批准后处理。

## 验证

### 已完成的只读检查

- 阅读 `package.json`、完整构建及分步构建脚本、原生子项目构建入口、签名脚本、electron-builder 配置及打包钩子。
- 搜索六个旧入口的引用，确认 `build-native-dependencies.mjs`、`build-win.mjs` 和构建文档需要同步调整。
- `node --check scripts/stage-sharp-native.mjs`：先前只读检查失败，原因是上述冲突标记；尚未修复。
- `git status --short`：已记录工作区有现存改动；未执行重置、暂存、构建或签名。

### 用户批准后执行的验证

- 对变更的 `.mjs` 执行 `node --check`，对变更脚本执行针对性的 ESLint 和格式检查，执行 `git diff --check`。
- 添加并执行 `tests/` 下的构建流程测试：检查三种目标的步骤和顺序、原生构建不依赖签名配置、分步打包不编译原生依赖、`--dir` 参数、非法参数及跨主机构建的提前失败。子进程替身测试不访问真实证书。
- 搜索六个旧命令及 Windows 交叉编译、`osslsigncode` 引用，确认可执行代码和当前构建文档已清理；不改写历史记录。
- 在 Windows 上执行 `npm run build:native:win:x64`，核查项目模块导出和目标架构；执行 `npm run native:test` 及必要的原生模块加载检查。
- 执行 `npm run build` 验证阶段 2；执行分步 `build:electron` 的 `--dir` 和完整 `build:win` 验证打包编排。只有现有安全配置可用时才运行真实签名，不读取或打印凭据；否则明确记录为未验证。
- 对实际生成的 Windows 目录和安装包检查签名、模块完整性及 Electron 加载情况；核对更新元数据对应最终安装包。
- macOS x64、arm64 的真实编译、目录打包、完整打包与签名验证需要 macOS 主机。当前 Windows 环境可以验证其调用编排，实际运行验收保留为明确的剩余项。

## 下一步

Windows 完整构建、目录产物和自签名安装包验证已完成。计划保持 active，macOS 两架构仍需要在 macOS 主机完成真实验收；独立 --dir 入口已有流程测试，未额外重跑真实打包。

## 2026-12-02 实施与验证结果

### 实际改动

- 删除约定的六个 npm scripts 和五个旧签名或 unpack 脚本；保留单独调试用的底层构建命令。
- 新增 scripts/build-application.mjs 统一完整与分步打包流程；build-win、build-mac 为薄入口，build-electron 提供 --dir 和第二个 -- 后的 builder 参数透传。
- 新增 scripts/build-target.mjs 统一三个目标、主机约束和参数重复校验；Windows 交叉编译分支已从原生入口与 adblock 移除。Windows npm、NAPI 与 cargo-cp-artifact 通过 Node CLI 调用，避免执行 .cmd 或 .bin shim 时的路径问题。
- build 仅做类型检查与应用代码构建；原生依赖阶段不再要求证书；Windows 完整与分步打包在开始构建前校验签名配置。
- 修复 sharp 钩子已有冲突标记；保持现有裁剪、校验与签名配置，不弱化 forceCodeSigning 或模块校验。
- tests/build/build-pipeline.test.mjs 增加 22 项流程回归；.gitignore 放行该测试目录。README、构建文档和 OCR 文档同步更新。

### 验证结果

- npm run build：通过，类型检查和主进程、preload、renderer 构建完成。
- node --test tests/build/build-pipeline.test.mjs：22 项全部通过。覆盖三个目标、完整和分步流程、--dir 与额外参数、跨主机拒绝、无签名配置的提前失败、参数错误、macOS 恢复成功与失败，以及带空格的 npm 路径传参。
- 对变更脚本执行针对性 ESLint --max-warnings 0：通过；13 个 JavaScript 文件 node --check 通过，Prettier --check 通过，git diff --check 通过。旧命令和 Windows 交叉编译引用在可执行脚本与当前构建文档中已清理。
- Windows 真实编译：mdict、accessibility、OCR 均完成 Rust release 编译；adblock 完成 release 编译并通过 Windows x64 PE 校验。四个新二进制在 Node 中加载成功，关键导出可用。
- npm run build:native:win:x64：受限环境先在 NAPI-RS 的硬链接操作失败；本机权限重试通过该步骤，但替换 mdict 预构建时报 EPERM。单独 accessibility 和 OCR 构建在复制预构建时均遇到 EBUSY。adblock 构建的旧文件删除遇到 EPERM。未修改依赖或添加绕过逻辑。
- npm run build:electron -- --platform win --arch x64 --dir 和 npm run build:win -- --dir：均因未配置 WIN_CSC_PASSWORD 或 WIN_CSC_KEY_PASSWORD 在任何构建步骤前退出，符合预期；实际签名与安装包尚未验证。
- node --test tests/native/ocr/windows.test.cjs：2 项通过，5 项集成测试跳过。
- npm run native:test：退出码 0，但 tests/native/mdict 目录缺失，实际运行 0 项，不能作为 MDict 功能测试通过的证据；本任务未改动既有测试入口。

### 工作区保护与限制

- 未重置、暂存或提交任何既有改动；electron-builder.yml 的用户改动保持原样。
- 预构建 .node 因文件锁未被替换；原有类型声明的 Git 差异与实施开始时一致。
- 原生产物的临时备份目录在工具调用结束后被隔离环境清理，无法用于跨调用恢复。adblock 原文件从保留的 .previous 原位恢复，恢复前后 SHA-256 一致；本次新增的 mdict/OCR 临时产物已删除。忽略目录中的 accessibility/windows 中间 .node 保留为本次编译结果。
- 因真实打包、签名以及 macOS 两架构运行验收仍未完成，计划不标记 completed、不归档。后续验证应先退出正在使用原生模块的进程，并使用工作区内的持久备份保存需保护的生成文件。

## 2026-12-02 Windows 安装包构建验收

- 用户提供证书密码并退出占用原生模块的 Electron 进程后，执行 npm run build:win -- --publish never，退出码 0。密码仅传入本次构建进程，未写入代码、记录或持久环境变量。
- Windows 原生依赖阶段完整通过：mdict、accessibility、OCR、adblock 编译与产物写入成功。此前文件替换失败的直接原因是 electron.exe（PID 21064）加载了原生模块，退出后恢复正常。
- 原有预构建和类型声明先备份到 tests/.win-build-backup-BaSFzV（Git 忽略目录）；本次新编译产物保留供后续构建使用，不再恢复为旧产物。
- 类型检查、electron-vite 构建、应用裁剪与架构校验、Windows 应用及 NSIS 安装和卸载程序签名、blockmap 生成全部通过；未发布。
- 产物：dist/dictol-0.4.4-x64-setup.exe，134451072 字节（128.22 MiB）。
- SHA-256：A491055729B1F5BF6B5E1A2DC6DF210586A5AAD575B3218EA219281B62F6ED18。
- Get-AuthenticodeSignature 检查安装包及应用目录中的 19 个 EXE/DLL/NODE 文件，全部为 Valid；安装包带签名时间戳。用户使用自签名证书，本机签名验证成功不代表其他机器已信任该证书，未修改系统信任配置。
- 打包版本为 0.4.4；全部 7 个原生模块均为 Windows x64 PE，并在打包后的 Electron 44.9.3 的 Node 模式中成功加载。
- app.asar 路径清单未发现 .env、PFX 或 P12；latest.yml 的版本与 SHA-512 与最终已签名安装包一致。
- 本次未执行安装和应用界面试用；macOS 真机构建及运行验收仍待完成，计划继续 active。
