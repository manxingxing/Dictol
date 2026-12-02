# 构建应用

使用 .nvmrc 指定的 Node 版本并先安装依赖。Windows x64 在 Windows 本机构建，需要 Rust MSVC 工具链、Visual Studio C++ Build Tools 和 Windows SDK；macOS 两种架构在 macOS 构建，需要 Rust 和 Xcode 工具链，OCR 编译 SDK 需要包含 macOS 15.2 接口。

Windows 原生编译前应退出正在使用这些原生模块的 Dictol 或开发进程，否则替换 `.node` 文件时可能出现 `EPERM` 或 `EBUSY`。

## 完整构建并打包

```bash
npm run build:win        # Windows x64
npm run build:mac        # macOS x64
npm run build:mac-arm64  # macOS arm64
```

三个入口共用相同流程：编译原生依赖 → 类型检查和应用代码构建 → 组装、裁剪与校验 → 应用签名 → 生成安装包或分发文件及更新元数据。完整构建每次都会调用原生编译，但编译器可以使用缓存。

## 分步构建

原生依赖包含 mdict、accessibility、OCR、adblock；macOS 另包含面板模块和系统翻译 Swift helper。这一阶段无需发布签名证书：

```bash
npm run build:native:win:x64
npm run build:native:mac:x64
npm run build:native:mac:arm64
# 通用入口，例如：
npm run build:native -- --platform win --arch x64
```

准备好对应目标的原生依赖后，复用它们构建应用并打包：

```bash
npm run build:electron -- --platform win --arch x64
npm run build:electron -- --platform mac --arch x64
npm run build:electron -- --platform mac --arch arm64
```

Electron 打包阶段执行类型检查和 electron-vite 构建，不重新编译原生依赖。macOS 系统翻译 helper 按架构生成到 native/system-translation/prebuilds/，打包时暂存到 resources/system-translation/。SQLite simple 扩展从 native/sqlite-simple/prebuilds/ 复制。打包时准备 sharp 目标依赖、排除其他架构文件、校验原生模块，再完成签名。

adblock 的产物保存在共享的 node_modules/adblock-rs/js/index.node，同一工作区内不要并行构建不同架构。分步构建时应先编译目标架构并紧接着打包，不要在两个阶段之间构建其他架构。macOS 完整跨架构构建在成功或失败后都会尝试恢复宿主 adblock；分步打包不做这种额外编译，需要时自行运行 npm run adblock:build 恢复宿主模块。

## 仅生成应用目录

完整构建和分步打包都支持 --dir，目录产物仍执行组装、裁剪、校验和应用签名，但不生成安装包：

```bash
npm run build:win -- --dir
npm run build:mac -- --dir
npm run build:mac-arm64 -- --dir
npm run build:electron -- --platform win --arch x64 --dir
npm run build:electron -- --platform mac --arch arm64 --dir
```

完整入口继续将参数透传给 electron-builder。分步入口的其他 electron-builder 参数放在第二个独立的 -- 后，例如：

```bash
npm run build:electron -- --platform win --arch x64 --dir -- --publish never
```

## 底层构建命令

- npm run build：仅类型检查与应用代码构建，不编译原生依赖、不打包或签名。
- npm run native:build：自动按当前支持的平台、架构编译项目维护的 Node 原生模块，不包含 adblock 和系统翻译 helper。可以通过 --target 或 DICTOL_NATIVE_TARGET 指定目标。
- npm run adblock:build：单独编译宿主 adblock，或用 --target 指定目标。
- npm run system-translation:build 和 npm run system-translation:stage：分别编译和暂存 macOS 系统翻译 helper。

## 签名与裁剪

Windows 打包需要 WIN_CSC_PASSWORD（或 WIN_CSC_KEY_PASSWORD）和 build/codesign.pfx，可通过 WIN_CSC_FILE 指定证书路径。完整构建和分步打包都会在启动构建前校验签名配置，再由 electron-builder 使用 Windows signtool 签名 EXE、DLL、NODE 和安装、卸载程序。--dir 同样需要签名配置。安装程序在生成更新元数据前完成签名，不再单独补签最终产物。

macOS 延续现有 ad-hoc 签名，不需要发布证书，也不进行 Developer ID 签名或公证。原生编译时已有的本地 ad-hoc 签名保留；组装后先裁剪、校验，再从内部二进制到外层 .app 依次签名并验证。

原生符号剥离由编译配置控制，打包阶段不额外调用 strip。打包钩子 scripts/strip-macos-signatures.mjs 的现有职责是裁剪、校验以及 macOS ad-hoc 签名。

构建默认使用 Electron 镜像，可通过 ELECTRON_MIRROR 覆盖。
