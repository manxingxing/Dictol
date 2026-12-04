# 可编辑文本选区即时翻译并替换

- 状态：active
- 创建日期：2026-12-03

## 目标与范围

### 需求

实现跨平台（`macOS > 13`、`Windows > 10`）的「翻译并替换」功能：用户在任意外部应用的可编辑输入框中选中一段文本（或光标位于可编辑输入框内且无选区时自动全选整框内容）并按下全局快捷键，不切换焦点，使用已启用的翻译服务将文本翻译后直接原地替换。同时补齐「第二语言」自动互译能力，并根治 macOS 系统翻译的短词误判与自动弹出语言下载窗问题。

### 涉及范围

1. **原生层（[native/accessibility](../../../native/accessibility)）**：
   - 在 macOS（Objective-C/ObjC++ N-API）和 Windows（Rust `napi-rs` + UI Automation / Win32）中统一新增两阶段会话接口：`captureEditableSelection`、`replaceEditableSelection`、`releaseEditableSelection`。
   - 支持有选区与无选区两种模式：存在非空选区时仅替换所选文本；**明确确认**焦点在可编辑输入框内、内容非空（排除占位符）、未超长度上限（10,000 字符）且选区长度为 0 时，在捕获阶段自动全选整框内容并验证选区生效后再翻译（绝不把“选区读取失败”降级为全选）。
   - 写回接口明确返回三态结果（`status: 'confirmed' | 'unconfirmed' | 'rejected'`），严格区分「写入前已拒绝（未发粘贴，原文保证未变）」「已确认写入」「已发送粘贴但验证超时未确认（不再重试，提示用户检查输入框）」。
   - 替换写回采用剪贴板安全备份 + 紧邻注入前二次校验 + 原生粘贴（`Cmd+V` / `Ctrl+V`）+ 轮询验证 + 双阶段剪贴板租约守卫（粘贴前防覆盖用户新复制、恢复前防覆盖用户新复制），保留目标应用的 Undo 栈并兼容现代编辑器（Chromium/Electron/AppKit/WinUI/Office 等）。Windows 端在捕获阶段前置目标进程完整性级别检查（UIPI），并在备份遇不可安全序列化格式或延迟渲染读取失败时于清空剪贴板前中止。
2. **源语言识别与「第二语言」路由（`src/shared/` + `src/main/` + `src/renderer/`）**：
   - 在「设置 → 翻译 → 默认目标语言」下方新增 **「第二语言」**（`secondaryTargetLanguage`），默认在目标语言为 `zh` 时取 `en`、否则取 `zh`，且与默认目标语言互斥（选到相同时自动互换）。
   - 引入 `eld`（纯 JS，**保留全语种模型、不限定 6 语言子集**），返回标准 ISO 639-1 语种码（如 `zh / en / ja / ko / fr / de / es / ru / ...`）；外包极简确定性规则：
     - CJK/中英混排按词权判定（CJK 字符数 ≥ 拉丁词数时按假名/谚文/汉字归类）；
     - 其余文本由 `eld` 全语种识别：`isReliable() && (top1 - top2) >= 0.15` 时直接采信，不向 6 语种收敛；
     - 短词歧义（如 `'do'`、`'annotation'`、`'Gift'` 等 `margin < 0.15` 或 `!isReliable()`）仅对 `getScores()` 中已有候选做偏好加权（`targetLanguage +0.15`、`secondaryTargetLanguage +0.12`、`en` 保底 `+0.08`），空候选纯拉丁词回退偏好拉丁语或 `en`；无文字信号返回 `null` 并路由至 `targetLanguage`。
   - 源语言命中默认目标语言时自动切换翻译至第二语言：
     - 「翻译并替换」无手动目标语言选择，始终按自动路由执行；遇到短词歧义时按偏好回退结果继续翻译并替换（用户可随时 `Cmd+Z` / `Ctrl+Z` 撤回）。
     - 划词/截图/剪贴板翻译弹窗（[SelectionTranslationWorkbench.tsx](../../../src/renderer/src/selection-translation/SelectionTranslationWorkbench.tsx)）与翻译页（[TranslationPage.tsx](../../../src/renderer/src/pages/TranslationPage.tsx)）**仅在 `sourceLanguage === 'auto'` 且目标语言仍由默认设置决定（用户未手动改选目标语言或点击互换）时**触发自动切换；一旦用户手动选定目标语言（例如默认中文/第二语言英语但手选日语），后续提交、切换服务与重试一律尊重手选目标语言。
3. **macOS 系统翻译修复（[native/system-translation/main.swift](../../../native/system-translation/main.swift) 与 [src/main/translation/system.ts](../../../src/main/translation/system.ts)）**：
   - 主进程在 `sourceLanguage === 'auto'` 时先用共享检测器得出源语言（支持任意 ISO 639-1 语种码，不限于 6 种）并传入，避免 helper 端用低阈值（`0.4`）将 `annotation` 等英文词误判为德语，同时也让 macOS 上已安装的其他语种（如西语、俄语等）可以直接由系统翻译处理。
   - helper 统一先调用 `LanguageAvailability().status(from: source, to: target)`，明确区分：
     - `.unsupported` → 返回「系统翻译不支持当前语言对。」
     - `.supported` → 返回「系统翻译尚未下载对应语言包，请在「设置 → 翻译 → 管理语言」中下载。」
     - `.installed` → 分版本执行：
       - **`macOS 26+`**：直接使用 `TranslationSession(installedSource: source, target: target)` 执行翻译（`canRequestDownloads == false`，无需挂载 `.translationTask` 或隐藏 `NSWindow`，系统级保证绝不弹下载窗）。
       - **`macOS 15.x`**：经 `.installed` 预检通过后走 `.translationTask` 执行翻译（极低概率的预检后并发卸载语言包竞态为 macOS 15 系统 API 固有边界）。
4. **「翻译并替换」专用顺序回退与主进程编排（[src/main/translation/service.ts](../../../src/main/translation/service.ts)、`src/main/action/`）**：
   - 仅用于「翻译并替换」：按翻译设置中的排列顺序取第一个已启用且配置就绪的服务；失败（含系统翻译语言包未下载或不支持该语言对）自动依次回退到下一个已启用服务，直到成功或全部失败。现有的翻译页与划词/截图/剪贴板翻译弹窗保持原有独立/并行翻译行为不变。
   - 复用非抢焦点状态浮窗（基于 [ocr-status-window.ts](../../../src/main/ocr/ocr-status-window.ts)），翻译期间统一显示「翻译中…」，输入框为空时轻提示「没有可翻译的文字」；按三态结果区分提示：「写入前已拒绝」提示具体原因（原文未改），「已确认写入」静默关闭，「已发送但结果未确认」提示「已发送替换，但无法确认写入结果，请检查当前输入框」且不重试。
5. **快捷键配置与设置页**：
   - 在「设置 → 键盘」（[KeyboardSettingsPage.tsx](../../../src/renderer/src/pages/settings/KeyboardSettingsPage.tsx)）新增 **「翻译并替换」** 全局快捷键配置项，默认值为空（未设置），支持录制、修改、清空与冲突回滚，前端通过 TanStack Query / Mutation 接入 IPC。

### 验收标准

1. **快捷键与配置**：
   - 「设置 → 键盘」可见「翻译并替换」配置项，首次默认为空；支持录制、修改、清空，重启后保持生效；快捷键冲突时拒绝保存、回滚旧配置并报错。
   - 「设置 → 翻译」的「默认目标语言」下方可见「第二语言」下拉框，默认与默认目标语言不同；两者选择相同时自动互换，重启后持久化生效。
2. **即时翻译并替换（正常路径与剪贴板保障）**：
   - 在外部应用的可编辑输入框（macOS：Notes / TextEdit / Chrome / VS Code 等；Windows：Notepad / Chrome / Edge / VS Code / Word 等）中：① 选中部分文本后触发快捷键，仅替换选中文本；② 光标位于非空输入框内且无选区时触发快捷键，自动全选整框内容并替换为译文。全流程不抢焦点，浮窗显示「翻译中…」，完成后浮窗关闭。
   - 替换完成后目标应用按 `Cmd+Z` / `Ctrl+Z` 可撤回。
   - macOS 完整备份/恢复 `NSPasteboard` 全部条目与类型；Windows 完整备份/恢复所有可安全 `HGLOBAL` 复制的标准格式及应用注册格式（含 HTML/RTF/Office 注册格式，且不污染 `Win+V` 剪贴板历史）。遇到不可安全备份的独占格式、延迟渲染读取失败或超限时，于清空剪贴板前中止并保留原剪贴板；写入临时译文后若用户新执行了复制，立即中止粘贴并保留用户新剪贴板内容。
3. **三态写回语义**：
   - 写入前拒绝（`rejected`）：不发送粘贴按键，保证原文不变，安全恢复剪贴板（若已写入且租约未变），提示具体原因。
   - 已确认写入（`confirmed`）：验证命中译文后按租约恢复剪贴板并静默关闭浮窗。
   - 已发送但验证超时（`unconfirmed`）：等满宽限期后仅在租约未变时恢复剪贴板，不重试、不二次写入，浮窗提示「已发送替换，但无法确认写入结果，请检查当前输入框」。
4. **「翻译并替换」服务顺序回退**：
   - 仅「翻译并替换」默认使用翻译设置中排在最前的已启用且就绪的服务；若首个服务失败，自动按顺序回退到后续已启用服务直至成功。
   - 无可用服务或全部失败时，浮窗提示错误原因且原文不被修改；现有翻译页与翻译弹窗原有行为不受影响。
5. **第二语言自动互译、手选优先级与系统翻译修复**：
   - **偏好回退契约验收**（覆盖多语言组合）：
     - `zh / en`：`annotation`、`do`、`Gift` 按偏好回退至 `en` → 翻为 `zh`；中文及中英混排（如 `"这个 API 的 timeout 太短了"`）判为 `zh` → 翻为 `en`。
     - `zh / de`：`Gift` 等德/英歧义短词按偏好偏向 `de` → 翻为 `zh`。
     - `en / zh`：西语长句（如 `"Hola, ¿cómo estás hoy?"`）高置信度识别为 `es`（不强行收敛到 6 语种）→ 翻为 `en`；中文 → 翻为 `en`；英文 → 翻为 `zh`。
     - 「翻译并替换」遇到上述低置信度/短词歧义时，按偏好回退结果继续完成翻译替换。
   - **手选目标语言优先级**：在翻译页或划词翻译弹窗中，默认中文/第二语言英语时，用户保持源语言为 `auto` 并手动选择目标语言为「日语」后提交中文、切换服务或重试，结果保持翻译为日语，不被自动切回英语；弹窗收到新选区时重置回自动目标语言。
   - **macOS 系统翻译**：
     - `annotation` 在 `zh / en` 配置下按 `en → zh` 正常翻译，不误判德语。
     - 语言对未下载（`.supported`）返回「未下载语言包，请前往管理语言下载」，语言对不受支持（`.unsupported`）返回「不支持当前语言对」。
     - `macOS 26+` 使用 `TranslationSession(installedSource:target:)` 系统级禁止弹窗；`macOS 15.x` 通过 `.installed` 预检拦截未下载语言包。在「翻译并替换」中失败后无缝回退至下一已启用服务。
6. **安全与异常边界**：
   - 输入框为空或仅含占位符文本时，不触发全选，轻提示「没有可翻译的文字」并结束；全文超过长度上限（10,000 字符）时，在全选前直接返回超长提示，不误全选超长文档；选区读取失败时绝不降级为全选。
   - 焦点位于只读文本、非可编辑区域或密码框（`AXSecureTextField` / `AXProtectedContent` / `CurrentIsPassword`）时，拒绝替换并提示，不泄露密码、不改动剪贴板。
   - 翻译期间用户切换应用、切换输入框、编辑原文或改变选区时，写前校验中止替换并提示，绝不误贴到其他位置。
   - macOS 无辅助功能权限时明确提示；Windows 目标为管理员提权进程时在**捕获阶段**通过进程完整性级别独立检查直接返回 `elevated-target` 并提示，不发起翻译请求也不改动剪贴板；快速重复触发不发生并发写回错乱、资源泄漏或修饰键卡死。
7. **工程质量**：
   - `npm run typecheck`、`npm run lint`、`electron-vite build` 通过。
   - `native/accessibility`（macOS arm64/x64 与 Windows x64 交叉编译）及 `native/system-translation` 构建通过。
   - `tests/` 下全部新增及既有回归测试通过。

## 步骤与进度

### 阶段 1：第二语言配置、统一语言识别与系统翻译修复

- [x] 安装 `eld` 依赖，在 `src/shared/translation-language.ts` 实现 `detectLanguage`（返回任意 ISO 639-1 语种码或 `null`）与 `resolveTargetLanguage`（CJK/混排词权 + `eld` 全语种识别 + `isReliable() && margin >= 0.15` 放行 + 候选偏好加权重排 + 空候选纯拉丁词回退）。
- [x] 在 [src/shared/translation.ts](../../../src/shared/translation.ts)、[src/main/app-config.ts](../../../src/main/app-config.ts)、[src/main/translation/service.ts](../../../src/main/translation/service.ts)、[src/main/controller/translation.ts](../../../src/main/controller/translation.ts)、[src/preload/index.ts](../../../src/preload/index.ts) 及 `index.d.ts` 中新增 `secondaryTargetLanguage` 读写与校验（互斥自动互换）。
- [x] 在 [TranslationSettingsPage.tsx](../../../src/renderer/src/pages/settings/TranslationSettingsPage.tsx) 的「默认目标语言」下方新增「第二语言」选择项（通过 TanStack Query / Mutation 管理保存）；在 [SelectionTranslationWorkbench.tsx](../../../src/renderer/src/selection-translation/SelectionTranslationWorkbench.tsx) 与 [TranslationPage.tsx](../../../src/renderer/src/pages/TranslationPage.tsx) 接入 `resolveTargetLanguage` 并维护 `manualTarget` 状态，确保用户手选目标语言或互换语言后优先级高于自动互译（含提交、切换服务、重试），弹窗收到新选区时重置为自动模式。
- [x] 更新 [src/main/translation/system.ts](../../../src/main/translation/system.ts) 与 [native/system-translation/main.swift](../../../native/system-translation/main.swift)：
  - 主进程在 `sourceLanguage === 'auto'` 时传入统一识别后的任意 ISO 639-1 源语言。
  - helper 先调用 `LanguageAvailability().status(from: source, to: target)`，区分 `.unsupported` 与 `.supported` 返回明确错误 JSON。
  - 状态为 `.installed` 时，`#available(macOS 26.0, *)` 走 `TranslationSession(installedSource: source, target: target)`（无需隐藏窗口和 `.translationTask`，禁止下载弹窗）；macOS 15.x 走现有 `.translationTask`。重新构建并 stage `dictol-system-translation`。

### 阶段 2：原生接口定义与 macOS 实现（`native/accessibility`）

- [x] 扩展 [native/accessibility/index.d.ts](../../../native/accessibility/index.d.ts)、[index.js](../../../native/accessibility/index.js) 和 [build.mjs](../../../native/accessibility/build.mjs)，导出并校验 `captureEditableSelection`、`replaceEditableSelection`（返回三态 `{ status: 'confirmed' | 'unconfirmed' | 'rejected', failure? }`）、`releaseEditableSelection`。
- [x] 新增 `native/accessibility/macos/src/editable_replacement.h` 与 `editable_replacement.m`（参考 `/Users/alan/projects/Seven`）：
  - 权限校验（`AXIsProcessTrusted`）、前台应用焦点捕获（应用级焦点优先，回退系统级焦点并核对 PID）、Electron/Chromium 按需开启并可恢复的 `AXManualAccessibility` / `AXEnhancedUserInterface`。
  - 可编辑性与安全过滤（拒绝 `AXSecureTextField`、`AXProtectedContent`、多选区、只读控件）。
  - Range 与 TextMarker 双路径选区读取、占位符过滤、UTF-16 快照和选区锚点矩形；当确认可编辑、非空、未超长度上限且 `range.length == 0` 时，发送 `CGEventPostToPid(Cmd+A)` 并以 20ms 步长轮询（上限 600ms）确认非空选区生效（TextMarker 路径需校验覆盖整框）后更新基线快照，若未生效则返回 `selection-unavailable`（绝不将读取失败降级为全选）。
  - 写回顺序：先备份全部 `NSPasteboard` 条目/类型并写入译文（记录 `leaseChangeCount`）→ 紧邻发送前二次校验（前台 PID、焦点元素 `CFEqual`、内容与选区快照、`pasteboard.changeCount == leaseChangeCount`；任一不符则 `rejected`，仅在租约未变时恢复剪贴板）→ `CGEventPostToPid(Cmd+V)` → 50ms 轮询 AX 写回验证（最长 1000ms）：命中返回 `confirmed`，超时返回 `unconfirmed`（不重试）；结束时仅当 `changeCount == leaseChangeCount` 恢复原剪贴板，并释放会话还原临时 AX 标志。
- [x] 更新 [addon.mm](../../../native/accessibility/macos/src/addon.mm) 和 [macos/build.mjs](../../../native/accessibility/macos/build.mjs)，编译生成 macOS `darwin-arm64` / `darwin-x64` 预构建产物。
- [x] 新增 `tests/native/accessibility/macos/editable-replacement.m` 覆盖快照校验、占位符过滤、写回三态结果与边界错误码。

### 阶段 3：Windows 原生实现（`native/accessibility/windows`）

- [x] 在 [native/accessibility/windows/Cargo.toml](../../../native/accessibility/windows/Cargo.toml) 补充 Win32 features（`Win32_UI_WindowsAndMessaging`、`Win32_UI_Input_KeyboardAndMouse`、`Win32_System_DataExchange`、`Win32_System_Memory`、`Win32_System_Variant`、`Win32_Security` 等）。
- [x] 新增 `native/accessibility/windows/src/editable_replacement.rs`：
  - **捕获阶段**：MTA COM 中获取前台 `HWND`、`pid` 与 `GetFocusedElement()`，拒绝自身进程、禁用元素与密码框（`CurrentIsPassword`）；**独立检查目标进程完整性级别**（`OpenProcessToken` + `GetTokenInformation(TokenIntegrityLevel)` / `ERROR_ACCESS_DENIED`），目标提权高于当前进程时直接返回 `elevated-target`。
  - 可编辑性判定：`ValuePattern.CurrentIsReadOnly` + 向上最多 8 层同进程 `TextPattern` / `TextPattern2` / `TextEditPattern` + `selection_range.GetAttributeValue(UIA_IsReadOnlyAttributeId)` + `CaretRange` / `ControlType` / `ES_READONLY`。
  - 选区读取与上下文快照：主路径 UIA `TextPattern::GetSelection` + 上下文指纹与物理坐标锚点；兜底路径对仅有 `ValuePattern` 的单行 Win32 `Edit` 控件用 `EM_GETSEL` 读取选区起止（此类单行 Win32 `Edit` 写回时支持定向 `EM_REPLACESEL(TRUE)` 保留 Undo，其余现代控件走原生粘贴）。当确认可编辑、非提权、全文非空且未超长度上限（10,000 字符）、且当前选区长度为 0 时，执行自动全选：优先用 UIA `DocumentRange().Select()`（单行 Win32 `Edit` 用 `EM_SETSEL(0, -1)`），不支持时再等待修饰键释放并紧邻重检后回退 `SendInput(Ctrl+A)`，随后以 20ms 步长轮询确认单选区生效并作为基线快照；若未生效返回 `selection-unavailable`（绝不将读取失败降级为全选）。
  - **写回阶段（先准备、紧邻注入前原子校验）**：
    1. 用 `GetAsyncKeyState` 等待/清理快捷键残留修饰键（上限 150ms）。
    2. `OpenClipboard`（带短重试）全量 `EnumClipboardFormats` 备份所有可安全 `HGLOBAL` 复制的标准格式与应用注册格式（`0xC000..0xFFFF`），跳过不可跨内存序列化的 GDI/私有句柄（如有 `CF_DIB` 时跳过 `CF_BITMAP`）；若遇到无法安全备份的独占格式、延迟渲染 `GetClipboardData` 返回 NULL 或总备份超过安全上限（32MB），在 `EmptyClipboard()` 之前中止返回 `rejected`（`clipboard-backup-failed`）。
    3. 写入 `CF_UNICODETEXT` 与屏蔽 `Win+V` 历史标记（`ExcludeClipboardContentFromMonitorProcessing`、`CanIncludeInClipboardHistory = 0`），记录 `lease_seq = GetClipboardSequenceNumber()`。
    4. **紧邻 `SendInput` 前执行一次性最终校验**：核对 `GetForegroundWindow() == hwnd`、`pid`、`GetFocusedElement().GetRuntimeId()`、选区与上下文快照、以及 `GetClipboardSequenceNumber() == lease_seq`。若剪贴板序列号已变化，立即中止返回 `rejected`（`clipboard-changed`）且**不恢复旧剪贴板**以保留用户新复制；若焦点/内容/选区变化，按租约恢复剪贴板并返回 `rejected`。
    5. 立刻原子调用 `SendInput(Ctrl+V)`（若返回 0 则恢复剪贴板并返回 `rejected` / `write-failed`）。
    6. 50ms 步长轮询 UIA 验证写回（上限 600ms）：命中返回 `confirmed`，超时返回 `unconfirmed`（不重试）；结束时仅当 `GetClipboardSequenceNumber() == lease_seq` 恢复原剪贴板。
- [x] 在 [lib.rs](../../../native/accessibility/windows/src/lib.rs) 注册 3 个 `AsyncTask` N-API 导出，补充 Rust 单元测试并执行 Windows 目标编译检查/交叉编译。

### 阶段 4：「翻译并替换」专用顺序回退与主进程编排

- [x] 在 [src/main/translation/service.ts](../../../src/main/translation/service.ts) 新增仅供「翻译并替换」使用的 `translateWithFallback`：按配置顺序遍历 `enabled && available` 的服务，单服务失败或返回空内容自动尝试下一个，支持外部 `AbortSignal` 立即中止与每服务超时控制；不改变现有 `start()` 给翻译页与翻译弹窗提供的行为。
- [x] 扩展 [src/main/ocr/ocr-status-window.ts](../../../src/main/ocr/ocr-status-window.ts)（支持自定义进度文案，如「翻译中…」），保持非抢焦点（`focusable: false` + `showInactive()`）且不影响现有 OCR 提示文案。
- [x] 新增 `src/main/accessibility/editable-replacement.ts` 适配双平台调用（Windows 负责用 `screen.screenToDipPoint` 转换物理锚点坐标）。
- [x] 新增 `src/main/action/replace-editable-selection.ts`：管理单会话互斥（写回中忽略新触发、读取/翻译中重触发取消旧会话并释放原生资源）、调用捕获 → 自动解析目标语言 → 展示「翻译中…」浮窗 → 调用 `translateWithFallback` → 调用写回替换 → 按 `confirmed` / `unconfirmed` / `rejected` 三态分别提示并确保释放原生会话。

### 阶段 5：快捷键注册、IPC 与设置页接入

- [x] 在 [src/shared/shortcuts.ts](../../../src/shared/shortcuts.ts)、[src/shared/translation.ts](../../../src/shared/translation.ts)、[src/main/app-config.ts](../../../src/main/app-config.ts) 新增 `REPLACE_EDITABLE_SELECTION_SHORTCUT = 'replaceEditableSelection'`（默认值 `''`）与状态/结果类型。
- [x] 在 [src/main/app-runtime.ts](../../../src/main/app-runtime.ts) 接入 `actions.replaceEditableSelection`、全局快捷键注册/重启/注销与 `dispose()` 清理。
- [x] 在 [src/main/controller/translation.ts](../../../src/main/controller/translation.ts) 新增 `translation:replace-shortcut-status`、`translation:set-replace-shortcut`，在 [src/preload/index.ts](../../../src/preload/index.ts) 与 `index.d.ts` 暴露方法。
- [x] 在 [src/renderer/src/hooks/use-translation-shortcuts.ts](../../../src/renderer/src/hooks/use-translation-shortcuts.ts) 新增 TanStack Query / Mutation hooks，在 [KeyboardSettingsPage.tsx](../../../src/renderer/src/pages/settings/KeyboardSettingsPage.tsx) 添加 **「翻译并替换」** 快捷键配置行。

### 阶段 6：测试、验证与收尾

- [x] 新增单元测试 `tests/main/replace-editable-selection.test.cjs` 与 `tests/main/translation-language.test.cjs`：
  - 语言识别与路由：CJK、中英混排、多语言配置组合（`zh/en`、`zh/de`、`en/zh`）下的短词偏好回退（`annotation`、`do`、`Gift`）、空候选纯拉丁词回退、6 语种之外（西语/俄语）不被强行收敛、互斥互换、以及手选目标语言优先级（提交/切服务/重试）。
  - 翻译并替换主流程：顺序回退、全部失败/无服务、取消与重入保护、三态写回（`confirmed` / `unconfirmed` / `rejected`）各自提示与不二次写入、焦点/内容/剪贴板变更拦截、无选区自动全选与空输入框/超长文档保护、提权目标拦截、快捷键保存与冲突回滚。
- [x] 运行 `npm run typecheck`、`npm run build`、修改文件 ESLint/Prettier 检查、双平台原生构建与全部 `tests/` 回归测试。
- [ ] 完成 macOS（及 Windows）真实应用实机验收，更新本文档验证记录；满足验收后按规则归档并记录变更历史。

## 关键决策

- **两阶段会话化原生 API 与三态写回结果**：翻译网络耗时不可控，原生层拆分捕获与写回并通过 `sessionId` 关联快照。粘贴按键发出后不可逆，返回 `confirmed` / `unconfirmed` / `rejected` 三态：`unconfirmed` 不重试、不谎称原文未改，仅在等满宽限期且剪贴板租约未变时恢复剪贴板并如实提示用户检查输入框。
- **双平台写回策略与已知平台边界（不采用浏览器 AppleScript）**：
  - 放弃浏览器 AppleScript 路线（避免隐藏开关、逐应用授权及跨域 `iframe`/地址栏/Firefox/Electron/Windows 盲区）。
  - macOS 使用 `CGEventPostToPid(Cmd+V)` 定向投递，辅以完整 `NSPasteboard` 备份与双阶段 `changeCount` 守卫。
  - Windows 对支持 `EM_REPLACESEL(TRUE)` 的传统单行 Win32 `Edit` 可定向替换；对其余现代应用（Chromium/Electron/WinUI/Office 等），Windows 无通用的跨进程选区直写 API，因此采用「捕获阶段独立检查进程完整性级别（UIPI）+ 写回阶段先等待修饰键并全量安全备份剪贴板（含应用注册格式，遇不可备份或延迟渲染失败于清空前退出）+ 紧邻 `SendInput` 前一次性重检焦点/控件/内容/剪贴板序列号 + 原子 `SendInput(Ctrl+V)`」。`SendInput` 本身无法绑定目标窗口，紧邻重检与注入之间的亚毫秒窗口作为 Windows 平台固有边界记录。
- **保留 Win32 `Edit` 的轻量 `EM_GETSEL` 兜底**：Windows 10/11 仍存在单行 Win32 `EDIT` 控件，其 UIA 客户端代理仅提供 `ValuePattern` 而无 `TextPattern`；约 15 行兜底即可覆盖且不影响主路径。
- **语言检测采用 `eld` 全语种模型 + 极简置信差/偏好加权规则**：纯 JS 零原生依赖、macOS/Windows 与主进程/渲染进程行为完全一致；不限定 6 语言子集，高置信度（`isReliable() && margin >= 0.15`）直接采信；短词歧义（`'do'`、`annotation`、`Gift` 等）仅对 `getScores()` 已有候选叠加 `[targetLanguage, secondaryTargetLanguage]` 与 `en` 权重重排，并在翻译页/弹窗中尊重用户手选目标语言优先级。
- **macOS 系统翻译按 OS 版本分流并区分 `.supported` / `.unsupported`**：统一先通过 `LanguageAvailability().status(from:to:)` 区分不支持与未下载；`macOS 26+` 使用 `TranslationSession(installedSource:target:)` 从系统层面禁止下载弹窗，无需隐藏窗口和 `.translationTask`；`macOS 15.x` 经 `.installed` 预检后使用 `.translationTask`，不额外引入跨进程手动下载流，复用翻译设置页已有「管理语言」入口。
- **无选区自动全选的安全边界 & 精简状态提示**：仅在明确确认可编辑、非空（排除占位符）、未超长度上限（10,000 字符）且选区长度为 0 时才在捕获阶段自动全选（macOS 走 `CGEventPostToPid(Cmd+A)` + 轮询确认；Windows 优先走无输入竞态的 UIA `DocumentRange().Select()` / `EM_SETSEL`，不支持时再回退 `SendInput(Ctrl+A)`），绝不将选区读取失败降级为全选，且若全选后用户改选或取消选区会被写前校验安全中止；翻译过程中浮窗统一显示「翻译中…」，不暴露具体服务名切换细节。

## 验证

- `npm run build`（含 `typecheck:node`、`typecheck:web`、`electron-vite build`）：全部通过。
- `npx eslint`（覆盖全部改动/新增的 JS/TS/TSX 文件）：0 error，0 warning。
- `node --test tests/main/*.test.cjs`：共 122 项全部通过（含新增 `tests/main/translation-language.test.cjs`、`tests/main/replace-editable-selection.test.cjs` 及连续触发串行捕获回归测试）。
- macOS 原生构建与测试：
  - `node scripts/build-system-translation.mjs --arch arm64 && --arch x64 && stage`：通过，更新双架构 `dictol-system-translation` 并 stage 至 `resources/system-translation/`。
  - `node native/accessibility/build.mjs --target aarch64-apple-darwin` 与 `x86_64-apple-darwin`：通过，已验证 Node 加载全部 5 个导出。
  - `clang` 编译运行 `tests/native/accessibility/macos/editable-replacement.m`：通过（覆盖占位符过滤、严格写回验证防前缀/近邻误判、剪贴板缺失格式 fail-closed 备份）。
- Windows 原生交叉编译与单元测试：
  - `cargo check --manifest-path native/accessibility/windows/Cargo.toml --target x86_64-pc-windows-msvc --offline`：通过（0 warning）。
  - `cargo test --manifest-path native/accessibility/windows/Cargo.toml --lib --offline`：6/6 通过（覆盖严格写回校验、剪贴板不可复制格式 fail-closed、UTF-16 范围替换与端点前缀摘要）。
  - `cargo xwin build --manifest-path native/accessibility/windows/Cargo.toml --target x86_64-pc-windows-msvc --release --offline`：通过，已更新 `native/accessibility/prebuilds/win32-x64/accessibility.node`。
- 本轮代码评审修复记录（2026-12-04）：
  - Windows `OpenClipboard` 改为创建不可见 message-only `HWND` 作为自有剪贴板所有者，`EmptyClipboard()` 后写入失败立即在锁内恢复原剪贴板。
  - 双平台剪贴板备份严格 fail-closed：macOS 任意声明格式 `dataForType:` 返回 `nil` 时清空前中止；Windows 任意非冗余不可复制格式（仅排除已有 `CF_DIB`/`CF_DIBV5` 时的 `CF_BITMAP`）立即中止。
  - Windows 在持有剪贴板锁期间记录 `lease_seq`；双平台调整写前顺序为先校验焦点/控件/内容/选区，紧邻发送粘贴按键前再检查剪贴板租约。
  - Windows UIA 路径通过 `DocumentRange` + `MoveEndpointByRange` 保存并核对选区端点偏移与前缀摘要，避免误写到另一处相同文本。
  - 双平台去除宽松的 `contains` / 前缀子串短路验证，严格比对替换后的预期文档/上下文窗口，避免未写入时假阳性。
  - `ReplaceEditableSelectionAction` 串行化原生捕获与释放调用，防止旧慢捕获覆盖新单槽位会话。
  - macOS 修复 Electron/Chromium 只写 `AXManualAccessibility` 与容器焦点激活逻辑。
- 未验证项（保留在 `active/` 等待实机验收后归档）：
  - macOS 真实桌面应用（Notes / Chrome / VS Code / Slack 等）的辅助功能授权下端到端选区捕获、无选区自动全选、粘贴替换、Undo、剪贴板恢复与 macOS 系统翻译实机 XPC 调用（沙箱终端无辅助功能权限与 `translationd` 访问权限）。
  - Windows 实机 UIA 选区读写、提权目标 UIPI 拦截、Office/浏览器多格式剪贴板备份恢复与 `SendInput` 替换验收。
