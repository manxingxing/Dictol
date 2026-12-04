# 划词与悬停查词弹窗接入语境查词

- 状态：已实施，待客户端实机验收
- 创建日期：2026-11-30

## 目标与验收

划词工具条的词典按钮、划词查词快捷键和悬停词典查词快捷键，在打开词典弹窗前尝试取得本次词或短语的上下文。取得有效上下文且 AI 已启用时，词典页 header 提供「语境查词」图标。用户点击后才发起 AI 请求。语境页在加载、成功和失败时均可用现有的 `BookOpen` 图标返回原词典结果，恢复所选词典和已打开的词条。

划词上下文只从 macOS Accessibility 或 Windows UI Automation 获取。应用未暴露范围、读取超时或无法确认范围属于本次选区时，继续显示普通词典结果。悬停词典查词通过现有光标取词接口的 `include_context` 参数，在同一次调用中获取上下文。已有的单词 AI 入口和独立语境快捷键继续工作。

## 现状与可行性

- [划词工具条](../../../src/main/controller/selection-toolbar.ts)的快捷键分支和 `explain()` 都只把选中文字交给 action。`selection-hook` 已提供选中文字、来源程序名和可用的位置数据。工具条出现后，前台焦点可能变化，选区上下文应在收到原始选区事件时开始获取。[selection-hook 事件数据](https://github.com/0xfullex/selection-hook#what-you-get)
- [悬停入口](../../../src/main/action/selection-explanation.ts)已迁入 `SelectionExplanationAction.lookupUnderCursor()`。当前普通悬停从无障碍适配器得到词和词框，普通 OCR 分支已经在同一帧中提取句子和上下文。现有「语境」取词模式要求上下文成功，Windows 原生段落扩展失败时还可能丢掉已经命中的词。
- `8ee9c6965073eeb516081a5636e3bfdc616af253` 可复用的部分是 `ScanText` 入口、点击后调用现有语境 AI、按请求版本拒绝过期操作，以及从旧测试提取并发场景。该提交通过控制器保存 `hoverContext`，并借用会清空词典状态的 `beginOcrAiRecognition()`。当前实现应由 action 管理本次查词，并在弹窗内切换时保留词典结果。

## 执行步骤

### 1. 在两个平台验证并实现原生选区读取

- 在 `@dictol/accessibility-native` 增加异步选区读取 API，仅供划词工具条和划词快捷键使用。建议返回 `{ text, start, end, source }` 或空结果。`start`、`end` 是 `text` 内的 UTF-16 半开区间，`source` 携带能与划词事件核对的来源信息。沿用现有原生 worker，更新 JS 导出、TypeScript 声明和对应平台的预构建产物。首先在每个平台验证系统文本编辑器和至少一个浏览器的真实选区。
- macOS 从前台应用的焦点元素读取 `AXSelectedTextRange`，用 `AXStringForRange` 读取区间及附近文字。在同一元素能提供有效 `AXValue` 时，可按已验证的范围截取有限窗口。先用公开 AX 能力验证网页普通文字和输入框，确认跨节点选区是否能表示为同一连续范围。[Apple 选区范围](https://developer.apple.com/documentation/applicationservices/kaxselectedtextrangeattribute?language=objc)、[Apple 范围取文](https://developer.apple.com/documentation/applicationservices/kaxstringforrangeparameterizedattribute)
- Windows 在 UIA worker 中从 `GetFocusedElement()` 寻找可用的 `TextPattern`，通过 `GetSelection()` 获取实际选区。对单段非空范围，基于选区两端扩展有限范围并读取前缀和选区文本，按 UTF-16 长度计算偏移。校验 provider 返回的范围和实际文本是否一致。优先验证普通网页、输入框和跨行选区。[Microsoft 焦点元素](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomation-getfocusedelement)、[Microsoft 选区范围](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomationtextpattern-getselection)、[Microsoft 范围端点](https://learn.microsoft.com/en-us/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomationtextrange-moveendpointbyrange)
- 对权限缺失、密码控件、空选区、不连续选区和无法可靠定位的范围返回空结果。限制读取长度和等待时间，优先沿用现有平台限制。原生诊断记录耗时和失败类别，现有 macOS 悬停适配器也需移除会打印完整文本的结果日志。

### 2. 在弹窗打开前取得本次上下文

- 划词事件通过现有来源、焦点、词长和 AI 开关条件后，立即发起一次上下文读取。自动划词工具条可照常显示，点击词典按钮时复用该次读取和原始锚点。划词快捷键直接走同一流程。用户触发查词时先在 action 登记本次请求，再等待这次读取剩余的短超时，避免旧划词完成后盖过更新的悬停结果。以捕获对象区分两次划词，并核对原生选区文本、可用来源与位置。文本核对使用捕获时的原始选区，只做必要的换行和外侧空白归一化。选区撤销、改选或其它查词已开始时，丢弃迟到结果。
- 在主进程复用 [断句逻辑](../../../src/main/ocr/ocr-text.ts)。悬停用现有的词命中偏移，划词用选区范围，确保提交的原句片段覆盖完整选区。跨句或跨行的连续选区可在可读窗口内取包含整段选区的文本。上下文只包含查词词面或范围对应关系无法确认时视为缺失。弹窗 action 统一接收 `word` 和可选的 `{ sentence, context }`。
- 悬停词典查词继续调用 `readAccessibleText(x, y, includeContext)`。AI 启用时传入 `includeContext: true`（两个平台原生实现中的 `include_context`），直接消费同次命中返回的 `text` 和 `offset`。主进程将上下文视为可选，Windows 的段落扩展错误只省略上下文字段。独立语境快捷键沿用已有的「需要上下文」行为。无障碍已命中词时直接查词，无障碍确实无法命中时沿用现有 OCR 回退，复用普通 OCR 帧已有的上下文。保留空白处 `no-word-at-point` 短路、普通 OCR 裁剪和重试、词框高亮、弹窗定位以及 OCR 平台配置。记录改动前后的取词至弹窗耗时，用实机结果确定附加读取预算。

### 3. 在现有 action 中切换词典与语境

- [SelectionExplanationAction](../../../src/main/action/selection-explanation.ts) 持有当前查词的 `word` 和可选上下文，并管理展示版本。切换同一个词的词典时保留上下文。开始新的划词、悬停、弹窗内搜索或词条链接导航时替换本次查词，即使词面相同。关闭或销毁时清理状态，取消进行中的语境 AI 请求。延迟返回的原生、词典和 AI 结果需要通过当前版本检查。
- 词典视图有可恢复的结果后才能切入语境。切入时保留词典 payload、匹配列表、当前词典和已加载的 `WebContentsView`，暂时隐藏词条视图与词典切换栏。复用现有 `explainOcrContext()`、`OcrAiExplanation` 和摘抄保存流程。语境视图的返回能力由本次词典结果派生，独立语境快捷键可以继续直接显示语境结果。
- 返回时取消当前语境请求，恢复词典 payload 和对应词条视图。命中词条时重现原词典及阅读位置，空结果或错误时恢复原提示。使用当前弹窗位置和固定状态，避免重复查库或再次写入查词历史。同步切换栏显隐和原生词条视图边界。

### 4. 接入 header、IPC 与回归测试

- 在 `shared/selection-explanation.ts` 定义词典页可进入语境和语境页可返回的状态。通过现有 [IPC controller](../../../src/main/controller/selection-explanation.ts) 与 [preload](../../../src/preload/selection-explanation.ts) 增加带当前 `requestId` 的切换动作。controller 校验来源窗口和参数，action 校验版本、模式、上下文与 AI 开关。词典页通过现有推送 payload 获取按钮可用状态，语境展示沿用当前结果推送。
- [弹窗 renderer](../../../src/renderer/src/selection-explanation) 的词典 header 沿用已有按钮尺寸、提示与可访问名称，新增 `ScanText`「语境查词」。语境 header 用 `AiExplanation` 已有的 `BookOpen` 图标和「返回词典解释」提示。普通 AI 返回和语境返回可复用同一个按钮组件，由各自的动作决定如何返回。沿用弹窗已有的 IPC 推送和按钮命令模式。
- 更新 `tests/main/selection-lookup.test.cjs` 和 `tests/main/ocr-routing.test.cjs`。覆盖悬停词典查词按 AI 开关传递 `includeContext`，以及取到词但缺少上下文时直接显示词典结果。参考旧提交的用例补齐 action 切换测试，重点覆盖同词不同语境、切换词典后仍可查语境、词典为空仍可查语境、返回时 AI 请求尚在进行、旧 IPC 点击和迟到结果。用现有原生测试目录验证选区范围与 UTF-16 偏移，包括中文、emoji、重复词和跨行选区。

## 验证与风险

- 本次评估已阅读参考提交、当前调用链和平台 API 文档。按 `native/accessibility/README.md` 的 `clang` 命令编译并运行现有 macOS AX 回归测试，结果为 `AX fallback integration scenarios passed`。运行 `node --test tests/main/{selection-lookup,hover-word-anchor,ocr-routing}.test.cjs` 时，三个文件都因当前工作树缺少 `esbuild` 而未执行用例。
- 实施后运行 `npm run typecheck`、上述 Node 测试以及 `tests/main/selection-toolbar-lifecycle.test.cjs` 和新增的 action 回归测试。运行 macOS AX 测试、`npm --prefix native/accessibility run build` 和 `npm run native:build:win-x64`，并在两平台实际加载新产物，确认原生选区 API 导出可用。
- macOS 和 Windows 分别手测系统编辑器、浏览器网页和输入框，以及无法读取选区的应用。覆盖自动划词工具条、划词快捷键、悬停无障碍命中、悬停 OCR 回退、禁用 AI、快速切换同词不同选区、请求失败后返回、词典切换和关闭再打开。验证语境请求只在点击时发出，返回后保留词典和词条阅读位置。
- 最大的不确定性是网页、PDF 和自绘控件暴露选区的程度，以及原生读取的耗时。实机验收优先确认原生选区能力。对于无法确认范围或超过预算的场景，验收结果是普通词典可用、语境图标隐藏。评估阶段验证了现有 macOS AX 基线，实施后的验证记录见下方。

## 实施结果

- [x] macOS 和 Windows 增加 `readAccessibleSelection()`。返回有限上下文窗口、UTF-16 选区范围和 `programName`。macOS 使用公开 AX 范围属性与范围取文，Windows 使用 UIA `GetSelection()` 与范围端点扩展。不可用时返回失败类别。
- [x] 划词工具条和划词快捷键在原始选区事件时开始读取上下文，主进程核对程序标识与选中文本，使用原生范围区分上下文中的重复词，并支持覆盖完整选区的跨句断句。等待上限为 1.2 秒。用户改选、点击、按键、滚轮或开始新查词时，过期读取结果无法打开旧词弹窗。
- [x] 悬停词典查词按 AI 开关传递现有 `includeContext`，原生实现继续使用 `include_context`。无障碍上下文缺失时保留已命中的词，普通 OCR 分支复用已有上下文。
- [x] action 持有本次上下文和可恢复的词典 payload。词典、普通 AI、语境 AI 使用带请求版本的切换，返回词典时恢复已加载视图、所选词典和阅读位置。语境 AI 沿用现有解释与摘抄保存流程。
- [x] header 增加语境按钮。普通 AI 和语境 AI 共用返回词典按钮。新增切换 IPC 通过 TanStack mutation 调用。
- [x] 独立自检发现并修复等待期间的撤销问题，以及 macOS 延迟 hide 通知误清监听的问题，相关测试覆盖了延迟 hide 后的鼠标、键盘与滚轮撤销。
- [ ] macOS 和 Windows 客户端真实应用选区、取词耗时与弹窗交互验收。

### 实施中的具体选择

- 原生来源字段采用 `programName`，与 selection-hook 的 macOS bundle identifier、Windows 可执行文件名保持一致。主进程核对来源和范围内的原始选中文本，控制器与 action 用捕获对象和请求版本隔离并发读取。
- 两平台各扩展选区前后最多 4096 个字符单位，最终由主进程截取覆盖选区的原句及相邻句。跨行选区保留原文偏移，选区两端的空白在断句前修整。
- 实施验证复用了 `/Users/alan/projects/Dictol/node_modules` 的已有依赖。当前工作树 `node_modules` 中为本地链接，`@dictol/*` 指向当前工作树的原生模块。

### 改动文件

- 原生接口与构建包括 `native/accessibility/index.js`、`index.d.ts`、`README.md`、`build.mjs`，`macos/build.mjs`、`macos/src/accessibility.m`、`macos/src/addon.mm`，`windows/Cargo.toml`、`windows/index.d.ts`、`windows/src/lib.rs`、`windows/src/ui_automation.rs`，以及三个平台的 `prebuilds/*/accessibility.node`。
- 主进程包括 `src/main/accessibility/selection-context.ts`、`accessibility/platforms/macos.ts`、`accessibility/platforms/windows.ts`、`action/selection-explanation.ts`、`controller/selection-toolbar.ts`、`controller/selection-explanation.ts`、`ocr/accessibility.ts`、`ocr/ocr.ts`、`ocr/ocr-text.ts`。
- 弹窗协议与界面包括 `src/shared/selection-explanation.ts`、`src/preload/selection-explanation.ts`、`src/renderer/src/hooks/use-explanation-mode.ts`，以及 `src/renderer/src/selection-explanation/` 下的 `main.tsx`、`SelectionExplanationApp.tsx`、`DictionaryExplanation.tsx`、`AiExplanation.tsx`、`OcrAiExplanation.tsx`、`DictionaryResultButton.tsx`。
- 测试包括 `tests/main/popup-context-lookup.test.cjs`、`selection-lookup.test.cjs`、`hover-word-anchor.test.cjs`、`selection-toolbar-lifecycle.test.cjs`，以及 `tests/native/accessibility/macos/selection-context.m`。

### 已执行验证

- `npm run typecheck` 通过，覆盖主进程和 renderer。
- `node --test tests/main/*.test.cjs` 85 项通过。随后补齐普通 AI 返回、两个平台参数传递和 macOS 延迟 hide 用例，`node --test tests/main/{popup-context-lookup,selection-lookup,selection-toolbar-lifecycle}.test.cjs` 32 项全部通过。
- `./node_modules/.bin/electron-vite build` 通过，主进程、preload 和 renderer 均成功构建。
- 对改动的 JS、TS、TSX 和测试文件运行 ESLint 与 Prettier 检查，通过。`git diff --check` 通过。Rust 使用 `cargo +1.97 fmt --manifest-path native/accessibility/windows/Cargo.toml --check` 验证格式。
- `npm --prefix native/accessibility run build` 和 `node native/accessibility/build.mjs --target x86_64-apple-darwin` 通过，更新 macOS arm64 与 x64 产物。arm64 模块可加载且新接口可调用，当前无可读选区时返回 `selection-unavailable`。
- 编译运行 `tests/native/accessibility/macos/ax-fallback.m` 和 `selection-context.m`，均通过，覆盖已有悬停回归及新增选区范围、UTF-16、读取窗口、空选区、密码控件和不连续选区。编译链接参数包括 ApplicationServices、Foundation、AppKit 和 NaturalLanguage。
- `cargo check --manifest-path native/accessibility/windows/Cargo.toml --target x86_64-pc-windows-msvc --offline` 通过。Windows release 交叉编译成功，NAPI CLI 随后的进程状态检查受沙箱限制而报 `spawn EPERM`。已将成功编译的 DLL 复制到 Windows `.node` 预构建，并核对三个平台产物均含两个查词接口。Windows 产物尚未在 Windows 上加载运行。
- 真实浏览器、PDF、自绘控件中的选区能力、两平台客户端交互、真实 AI 服务及取词延迟尚未验证。当前自动化验证使用 mock 或本地原生测试，计划保留在 active，等待客户端验收后归档。

### 划词上下文缺失跟进

- macOS 字符范围路径依赖选区下标和可读的文本窗口。网页可能只提供文本标记范围。现在字符范围拿不到上下文时，使用文档提供的文本标记，以文档顺序读取选区及两侧段落文字，并从实际读取的文本计算 UTF-16 偏移。每侧仍限制在 4096 个字符单位。[Apple 字符范围属性](https://developer.apple.com/documentation/applicationservices/kaxselectedtextrangeattribute) · [Chromium 文本标记实现](https://raw.githubusercontent.com/chromium/chromium/main/ui/accessibility/platform/ax_utils_mac.mm)
- Windows 焦点控件即使支持 TextPattern，也可能只返回空范围或光标位置。现在这种情况下会继续检查同一进程的祖先控件，从实际持有选区的文档读取上下文。主进程继续核对选区原文和来源程序。[Microsoft GetSelection](https://learn.microsoft.com/windows/win32/api/uiautomationclient/nf-uiautomationclient-iuiautomationtextpattern-getselection)
- `npm run typecheck` 和 `node --test tests/main/*.test.cjs tests/main/ocr/*.test.mjs` 通过，共 116 项。macOS `selection-context.m` 和 `ax-fallback.m` 均通过，重建了 macOS arm64、x64 模块。Windows Rust 检查和 `cargo xwin build --release` 交叉编译通过，已将生成的 x64 DLL 更新到预构建目录并核对接口。
- 当前终端没有 macOS 辅助功能权限，Windows 产物也尚未在 Windows 上运行。两平台真实应用中的上下文命中率和取词耗时仍待实测。
- 实机验收重点包括浏览器普通网页上的正向和反向选区、重复词和跨行选区、独立输入框，以及焦点控件和选区所在文档不同的场景。

### macOS 划词与悬停的上下文边界

- 划词的右侧段落扩展从选区末端找下一个段落末尾。选区结束于标题末尾时，这会读到正文。浏览器将跨块文本拼接成字符串时，还可能省略块之间的换行。
- 字符范围和文本标记能定位到文本节点时，划词与悬停沿用已有的行内扩展规则。划词从文本标记读取实际前缀来定位选区，并核对完整选区。无法映射时，使用可读的段落边界。右侧边界从选区的最后一个字符定位。已经确认选区且无法读取段落边界时，仅返回选区原文，避免再次从文档级文本推断上下文。
- 字符范围扩展限于文本节点和文本控件。文档容器需要文本标记来确定上下文边界。静态文本节点在划词和悬停时采用相同的换行规则，划词保留原始选区内的字符供主进程核对。
- macOS 原生回归覆盖标题与正文之间没有分隔符、选区结束在标题末尾、跨相邻行内节点和整段选区。悬停原生回归、`npm run typecheck` 和 116 项 Node 测试均通过。已重建 macOS arm64 和 x64 模块，真实网页上的选区结果待实测。

### Preview PDF 划词上下文缺失（2026-12-04）

- 用户确认 Preview 划词完全没有语境按钮，而同一 PDF 光标取词通过 Accessibility 命中。使用系统 PDFKit 创建带选区的 PDF 后，确认文档节点可提供 `AXSelectedText`，但不提供数字选区范围或文本标记范围。当前选区路径因此返回空结果。
- [x] 原生选区接口接收至多三个捕获位置。在范围接口不可用时，用同进程的命中文本节点、实际选中文字及词框位置验证范围，再复用已有静态文本上下文扩展。保持既有范围接口优先。
- [x] 补充原生回归，覆盖无范围选区、重复词、跨行及相邻行内节点短语、位置不匹配、歧义范围和密码拒绝。程序标识与捕获文本核对、旧请求隔离继续由现有主进程回归覆盖。
- [x] 重建 macOS 两个架构产物，运行原生和主进程相关测试并记录结果。当前终端无辅助功能权限，Preview 实机验收仍需客户端完成。
- 独立自检发现全选区外接框中点可能落在跨行空白，因此优先尝试原始鼠标结束、开始位置，最后尝试选区左边中点。修正了前置兄弟节点中的重复词错误消耗几何调用预算的问题，并补充回归。
- `npm run typecheck`、相关文件 ESLint/Prettier 和 `git diff --check` 通过。`node --test tests/main/{popup-context-lookup,selection-toolbar-lifecycle,selection-lookup,ocr-routing}.test.cjs` 共 43 项通过；`selection-context.m` 和 `ax-fallback.m` 编译运行通过。`npm --prefix native/accessibility run build` 与 `node native/accessibility/build.mjs --target x86_64-apple-darwin` 通过。arm64 模块加载、可选位置输入及非法输入拒绝验证通过。
- 原计划继续保留 active，等待已有的两平台客户端验收，包含本次 Preview 修复的真实 PDF 选区与耗时验证。
- 后续实测有一份 PDF 可用、一份不可用。继续排查不同文档的节点分组与读取限制，已请求失败 PDF 路径和具体选词，避免将尚未确认的编码或排版差异当作根因。
- 发现无范围划词路径直接拒绝超过 8192 字符的文本节点，而悬停可通过位置偏移读取长节点。新增回归复现该缺口后，改为复用已有位置定位，在命中位置附近截取最多 8192 字符，范围几何查询仍使用原节点的全局下标。重复词候选需覆盖定位字符，避免前方常用词耗尽几何查询预算。
- 划词读取新增不含原文的汇总日志 `[Accessibility] read Selection Context`，包含 `found`、`failure` 和 `elapsedMs`，可区分原生无选区、读取超时、来源不匹配、选中文字不匹配、上下文不可用与只有选中文字。
- 长节点及长节点内高频重复词原生回归通过，相关 43 项 Node 测试通过。仍未获得失败 PDF 的原文件，尚不能确认长节点限制就是该文档的具体根因。
