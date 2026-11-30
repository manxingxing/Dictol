# 截图翻译使用原生冻结选区

- 状态：active
- 创建日期：2026-11-30

## 目标与范围

原截图翻译先打开透明 Electron 选区窗口，松手后关闭窗口并等待 80 ms，再捕获区域并通过 PNG 交给 OCR。应用内容在框选期间可以变化，识别结果可能来自松手后的画面。目标是在遮罩出现前为各显示器采集静态快照，由原生窗口显示定格画面，确认后直接从用户看到的同一帧裁剪并识别。像素的采集、显示、裁剪和识别都在原生侧完成。 [截图翻译入口](../../../src/main/action/screenshot-translation.ts)

本次功能范围是 macOS 和 Windows 的截图翻译，仅做手动矩形选区。整窗点选、控件识别、智能吸附和标注留待后续。悬停查词和 AI 语境查词仅作为回归验证项。快捷键、菜单和托盘继续作为截图翻译入口，现有 OCR 配置、识别进度、错误提示和翻译浮窗继续用于该流程。 [现有流程文档](../../hover-and-screenshot-translation-flows.md)

### 验收标准

- 两端均可从任一显示器开始选区。十字光标下按住左键拖出矩形，松手确认。矩形限制在起始显示器内，宽和高都至少为 5 个逻辑单位，否则回到可重画状态。Esc 或再次触发快捷键可取消选区，取消后无 OCR 和翻译请求。
- 冻结前后切换测试页面上的可识别文字，框选时始终看到冻结前的文字，OCR 和翻译也采用该文字。每块显示器在遮罩出现前只采集一次。确认时直接裁剪源帧，识别结果与选区坐标返回主进程。原生路径中无整屏 PNG、图像数据的渲染进程 IPC 或等待遮罩消失再取图的固定延时。
- 两端以原 Electron 选区的十字光标、半透明遮罩、选框和顶部居中提示为共同视觉基准。遮罩用 `rgb(12 18 25 / 20%)`，边框用 `#c4c9d0` 和 2 个逻辑单位，选框内部保留 8% 白色底。提示文案为「拖动框选要翻译的文字 · Esc 取消」，距屏幕顶部 22 个逻辑单位，拖动期间隐藏。以逻辑尺寸绘制 UI，以实际像素裁图。 [macOS 绘制](../../../native/ocr/macos/src/frozen_region.m) · [Windows 绘制](../../../native/ocr/windows/src/frozen_region.rs)
- 单屏以及有负坐标、不同缩放比例的双屏下，底图、框选与裁剪边界对齐，翻译浮窗定位到选区附近。确认、取消和失败均清理遮罩、快照与事件处理资源。多次连续开启和取消后，可重新进入选区且应用持有的快照数量不会累积。

## 步骤与进度

- [x] 确认功能范围，核对两端现有原生采集、裁剪和 OCR 路径，以及 Dictol 当前框选行为和样式。
- [x] 定义截图翻译专用的原生选区会话。主进程读取本次 OCR 配置并传入原生侧。确认选区后，原生侧移除遮罩、持有裁剪图并返回屏幕矩形。主进程显示识别进度，再通过同一会话请求异步原生 OCR。区分取消与失败。框选期间再次触发快捷键、应用退出或显示器布局变化时清理会话，并拒收已取消会话的迟到回调。
- [x] 在 macOS 原生模块实现 Objective-C 框选层。参考 Seven 的 `NSPanel`、`NSView` 和鼠标事件处理，复用 `capture_display` 以及 macOS 13 单帧 `SCStream` 和 macOS 14+ `SCScreenshotManager`。在 AppKit 主线程显示快照和处理交互，将取图和 Vision OCR 放在后台。以每屏 `CGImage` 的实际尺寸换算选区，确认时保留独立的裁剪图并释放整屏引用。 [Seven 选区参考](https://github.com/crismakes/Seven/blob/9f74832a85f34d039d3428ccbb614c0d7c2fd8d0/Sources/Seven/FrozenScreenshotCapture.swift#L593) · [Dictol macOS 采集](../../../native/ocr/macos/src/capture.m)
- [x] 在 Windows Rust 原生模块实现 Win32 框选层。参考 `interactive-screenshot` 的遮罩绘制及鼠标事件处理，通过现有 `windows` crate 创建每屏置顶无边框窗口，用 `StretchDIBits` 绘制现有 BGRA `RawFrame`，独立处理窗口消息与绘制。复用用户在设置中选择的 GDI 或 WGC 和现有原生 OCR。以每屏物理像素裁剪，转换选区坐标供 Electron 定位浮窗。 [Win32 实现参考](https://github.com/stilltid/interactive-screenshot) · [Dictol Windows 取图](../../../native/ocr/windows/src/windows_screen_capture.rs) · [裁剪和识别](../../../native/ocr/windows/src/capture_ocr.rs)
- [x] 在 `ScreenshotTranslationAction` 接入原生选区会话，复用现有文本拼接、长度限制、进度及错误提示。两端接通后，清理旧框选窗口、对应的 preload、IPC 和构建入口，保留仍有调用方的截图与识别接口。同步更新现有流程文档中与截图翻译相关的说明。 [主进程入口](../../../src/main/action/screenshot-translation.ts) · [截图翻译设置 IPC](../../../src/main/controller/screenshot-translation.ts) · [构建入口](../../../electron.vite.config.ts)
- [x] 更新 `tests/main/` 和 `tests/native/` 下有关截图翻译的回归覆盖，完成静态验证、Electron 构建和原生预构建。记录基线可复现的失败及目标平台运行限制。 [实施记录](../../histories/2026-11/2026-11-30-frozen-region-screenshot-translation.md)
- [x] 完成 macOS 客户端实机功能验证，用户已确认通过。
- [ ] 完成 Windows 实机验收，补齐混合缩放双屏和内存记录。满足验收标准后归档计划、更新实施记录和建档记录中的计划链接。

## 关键决策

- 两端采用相同的交互、视觉规格和截图翻译结果格式，原生窗口各自实现。Seven 和 `interactive-screenshot` 用作源码参考，Windows 继续使用仓库已有的依赖。实际移植第三方代码时记录来源并保留相应的许可声明。
- 确认时只把裁剪区域的像素交给 OCR。若选区覆盖整帧，可直接转移该帧的所有权。关闭遮罩时释放未选屏幕的帧以及绘制资源。macOS 小区域裁剪需拥有独立像素，以免 `CGImageCreateWithImageInRect` 生成的子图继续持有整帧。各屏在冻结时记录显示器标识、逻辑范围和像素尺寸，以此作为选区换算依据。
- 现有截图翻译入口继续允许从任一显示器开始。全分辨率帧的内存成本随显示器数量和分辨率增加。验收记录单屏和双屏的冻结期内存峰值、确认及取消后的内存回落，并区分应用持有的帧和系统合成开销。
- Windows 取图失败沿用当前所选后端的错误反馈。macOS 沿用屏幕录制权限路径。打开遮罩前遇到权限、屏幕拓扑或采集失败时，结束整个选区会话并释放已获取的帧。
- 已采用原有原生图像句柄承载裁剪图。主进程发现过期结果时只释放句柄，识别任务自行持有像素引用。实行独立代码复核，处理了 Windows 消息等待唤醒、鼠标捕获释放、高 DPI 最小选区，及 macOS 并发取图和失活隐藏窗口的问题。翻译浮窗在屏幕底边附近改为优先放在选区上方。

## 验证

- `npm run typecheck`、`electron-vite build`、核心 TypeScript 文件的 ESLint 检查及 `git diff --check` 通过。`node --test tests/main/screenshot-translation.test.cjs tests/main/ocr-language.test.cjs tests/main/ocr-routing.test.cjs` 通过，19 项覆盖进度时序、取消、错误、晚到结果、混合缩放坐标转换和查词路由。
- 分别构建 `aarch64-apple-darwin`、`x86_64-apple-darwin` OCR 预构建，均通过。Windows x64 使用现有 SDK 和 `lld-link` 完成 Rust release 交叉编译及预构建导出检查，`cargo check --offline --tests --target x86_64-pc-windows-msvc` 通过。
- macOS 合成 Retina 图像测试通过，确认裁剪使用源帧像素，并可在保持裁剪图的同时释放整屏源图。macOS 预构建通过无显示器错误与重试探测。现有 macOS 原生测试中的 PNG OCR 字符几何、macOS 13 流帧夹具在当前沙箱失败，使用 `HEAD` 源码在临时目录复现了相同失败。Windows 的运行时测试在 macOS 跳过，Windows 原生裁剪测试已通过目标编译检查。
- 增加[双端实机验证入口](../../../tests/main/ocr/frozen-screenshot-smoke.cjs)。在有显示器的目标系统从仓库根目录运行 `npm exec --offline -- electron tests/main/ocr/frozen-screenshot-smoke.cjs`，确认遮罩里显示 `COBALT PAPER`，等 4 秒后再框选测试窗口里的大字。测试窗口会定时换字，验证命令断言 OCR 仍读到原字，并输出选区所在显示器和 Electron 主进程的开始、峰值、清理后 RSS。可加 `--display=1` 测副屏，在 Windows 加 `--engine=wgc` 测 WGC，加 `--cancel` 验证 Esc 返回空结果。主进程 RSS 与系统窗口合成开销分别记录。
- 实机脚本通过 `node --check`、ESLint 和 Prettier 检查，19 项截图翻译和查词路由测试再次通过。工具沙箱内 AppKit 枚举到零个显示器，`electron --version` 以 `SIGABRT` 退出。切换到 macOS 桌面会话后，Electron 44.9.3 能启动，单块 2× Retina 显示器和屏幕录制权限可用。
- 在 macOS 桌面会话用隔离 Electron 窗口和进程内 AppKit 事件完成单屏实测。测试窗口在遮罩打开后换字，原生 OCR 和实际 `ScreenshotTranslationAction` 交给翻译的仍是旧字，浮窗定位坐标属于选中显示器。2 pt 选区允许重画，连续五次通过 Esc 或再次触发入口取消，均关闭遮罩且未产生翻译请求。一次运行中主进程 RSS 从约 148 MiB 至峰值 254 MiB，五次取消后分别约为 197.2、197.5、197.5、197.6、197.6 MiB。该样本包含首次 OCR 加载与 Electron 窗口开销。
- 在 macOS 桌面会话执行 `DICTOL_SCREEN_CAPTURE_INTEGRATION=0 node --test tests/native/ocr/macos-native.test.cjs tests/native/ocr/macos.test.cjs`，7 项通过，2 项显式关闭的桌面抓取测试跳过。沙箱里失败的两项在桌面会话均通过。
- 同一单屏场景复跑并分别采样进程 RSS，Electron 主进程从约 148 MiB 至峰值 256 MiB，五次取消后约 201 MiB。WindowServer 约为 118.8 MiB，最后约 118.6 MiB。WindowServer 数据为系统进程总量，单次采样无法归因到 Dictol 或排除长期内存增长。
- 2026-11-30 用户确认 macOS 客户端实测通过。此次确认未细列显示器配置和内存数据，现有量化记录来自前述单屏实测，混合缩放双屏结果待单独记录。
- Windows 真机仍待验证 GDI/WGC、混合缩放双屏、取消和峰值内存。当前环境无可用 Windows 运行时。
