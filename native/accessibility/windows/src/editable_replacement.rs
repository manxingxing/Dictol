#[derive(Clone, Debug)]
pub struct EditableSelectionAnchor {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Debug)]
pub struct EditableSelectionCapture {
    pub session_id: String,
    pub text: String,
    pub selected_whole_field: bool,
    pub anchor: Option<EditableSelectionAnchor>,
    pub program_name: Option<String>,
}

#[derive(Clone, Debug)]
pub struct EditableSelectionCaptureResult {
    pub result: Option<EditableSelectionCapture>,
    pub failure: Option<String>,
}

#[derive(Clone, Debug)]
pub struct EditableSelectionReplaceResult {
    pub status: String,
    pub failure: Option<String>,
}

const CF_TEXT_ID: u32 = 1;
const CF_BITMAP_ID: u32 = 2;
const CF_METAFILEPICT_ID: u32 = 3;
const CF_OEMTEXT_ID: u32 = 7;
const CF_DIB_ID: u32 = 8;
const CF_PALETTE_ID: u32 = 9;
const CF_UNICODETEXT_ID: u32 = 13;
const CF_ENHMETAFILE_ID: u32 = 14;
const CF_HDROP_ID: u32 = 15;
const CF_LOCALE_ID: u32 = 16;
const CF_DIBV5_ID: u32 = 17;
const CF_OWNERDISPLAY_ID: u32 = 0x0080;
const CF_DSPTEXT_ID: u32 = 0x0081;
const CF_DSPBITMAP_ID: u32 = 0x0082;
const CF_DSPMETAFILEPICT_ID: u32 = 0x0083;
const CF_DSPENHMETAFILE_ID: u32 = 0x008E;
const CF_PRIVATEFIRST_ID: u32 = 0x0200;
const CF_PRIVATELAST_ID: u32 = 0x02FF;
const CF_GDIOBJFIRST_ID: u32 = 0x0300;
const CF_GDIOBJLAST_ID: u32 = 0x03FF;
const CF_REGISTERED_MIN: u32 = 0xC000;
const CF_REGISTERED_MAX: u32 = 0xFFFF;

pub fn is_non_serializable_clipboard_format(fmt: u32) -> bool {
    matches!(
        fmt,
        CF_BITMAP_ID
            | CF_METAFILEPICT_ID
            | CF_PALETTE_ID
            | CF_ENHMETAFILE_ID
            | CF_OWNERDISPLAY_ID
            | CF_DSPTEXT_ID
            | CF_DSPBITMAP_ID
            | CF_DSPMETAFILEPICT_ID
            | CF_DSPENHMETAFILE_ID
    ) || (CF_PRIVATEFIRST_ID..=CF_PRIVATELAST_ID).contains(&fmt)
        || (CF_GDIOBJFIRST_ID..=CF_GDIOBJLAST_ID).contains(&fmt)
}

pub fn is_copyable_hglobal_clipboard_format(fmt: u32) -> bool {
    matches!(
        fmt,
        CF_TEXT_ID
            | CF_OEMTEXT_ID
            | CF_DIB_ID
            | CF_UNICODETEXT_ID
            | CF_HDROP_ID
            | CF_LOCALE_ID
            | CF_DIBV5_ID
    ) || (CF_REGISTERED_MIN..=CF_REGISTERED_MAX).contains(&fmt)
}

/// Fail closed before EmptyClipboard() if any non-redundant clipboard format cannot be safely copied.
pub fn select_copyable_clipboard_formats(formats: &[u32]) -> Result<Vec<u32>, &'static str> {
    let has_dib = formats.iter().any(|&f| f == CF_DIB_ID || f == CF_DIBV5_ID);
    let mut copyable = Vec::with_capacity(formats.len());
    for &f in formats {
        if f == CF_BITMAP_ID && has_dib {
            // Windows synthesizes CF_BITMAP automatically from CF_DIB / CF_DIBV5.
            continue;
        }
        if is_non_serializable_clipboard_format(f) || !is_copyable_hglobal_clipboard_format(f) {
            return Err("clipboard-backup-failed");
        }
        copyable.push(f);
    }
    Ok(copyable)
}

pub fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    hash
}

pub fn replace_utf16_range(source: &str, start: usize, end: usize, replacement: &str) -> Option<String> {
    let units: Vec<u16> = source.encode_utf16().collect();
    if start > end || end > units.len() {
        return None;
    }
    let mut out = Vec::with_capacity(units.len() - (end - start) + replacement.encode_utf16().count());
    out.extend_from_slice(&units[..start]);
    out.extend(replacement.encode_utf16());
    out.extend_from_slice(&units[end..]);
    Some(String::from_utf16_lossy(&out))
}

pub fn normalize_verification_text(text: &str) -> String {
    text.replace("\r\n", "\n")
        .replace('\r', "\n")
        .trim()
        .to_owned()
}

pub fn verify_write_match(
    translated: &str,
    before_context: &str,
    after_context: &str,
    whole_field: bool,
    expected_full_value: Option<&str>,
    current_value: Option<&str>,
    current_window: Option<&str>,
) -> bool {
    let expected = normalize_verification_text(translated);
    if expected.is_empty() {
        return false;
    }
    if whole_field {
        return [current_value, current_window]
            .into_iter()
            .flatten()
            .any(|candidate| normalize_verification_text(candidate) == expected);
    }
    let expected_window =
        normalize_verification_text(&format!("{before_context}{translated}{after_context}"));
    if let Some(window) = current_window {
        if normalize_verification_text(window) == expected_window {
            return true;
        }
    }
    if let (Some(expected_full), Some(value)) = (expected_full_value, current_value) {
        if normalize_verification_text(value) == normalize_verification_text(expected_full) {
            return true;
        }
    }
    false
}

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::ptr;
    use std::sync::atomic::{AtomicU64, Ordering};
    use std::sync::Mutex;
    use std::thread;
    use std::time::Duration;

    use windows::core::{BOOL, BSTR, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{
        CloseHandle, ERROR_ACCESS_DENIED, GetLastError, GlobalFree, HANDLE, HGLOBAL, HWND, LPARAM,
        WPARAM,
    };
    use windows::Win32::Security::{
        GetSidSubAuthority, GetSidSubAuthorityCount, GetTokenInformation, TOKEN_MANDATORY_LABEL,
        TOKEN_QUERY, TokenIntegrityLevel,
    };
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
        CoUninitialize,
    };
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, EnumClipboardFormats, GetClipboardData,
        GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
    };
    use windows::Win32::System::Memory::{
        GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock,
    };
    use windows::Win32::System::Ole::{
        SafeArrayDestroy, SafeArrayGetElement, SafeArrayGetLBound, SafeArrayGetUBound,
    };
    use windows::Win32::System::Threading::{
        GetCurrentProcess, GetCurrentProcessId, OpenProcess, OpenProcessToken, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION, QueryFullProcessImageNameW,
    };
    use windows::Win32::System::Variant::VT_BOOL;
    use windows::Win32::UI::Accessibility::{
        CUIAutomation, IUIAutomation, IUIAutomationElement, IUIAutomationTextEditPattern,
        IUIAutomationTextPattern, IUIAutomationTextPattern2, IUIAutomationTextRange,
        IUIAutomationValuePattern, TextPatternRangeEndpoint_End, TextPatternRangeEndpoint_Start,
        TextUnit_Character, UIA_ComboBoxControlTypeId, UIA_DocumentControlTypeId,
        UIA_EditControlTypeId, UIA_IsReadOnlyAttributeId, UIA_TextEditPatternId,
        UIA_TextPattern2Id, UIA_TextPatternId, UIA_ValuePatternId,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetAsyncKeyState, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
        KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP, SendInput, VIRTUAL_KEY, VK_CONTROL, VK_LCONTROL,
        VK_LMENU, VK_LSHIFT, VK_LWIN, VK_MENU, VK_RCONTROL, VK_RMENU, VK_RSHIFT, VK_RWIN,
        VK_SHIFT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        CreateWindowExW, DestroyWindow, GWL_STYLE, GetClassNameW, GetForegroundWindow,
        GetWindowLongW, GetWindowThreadProcessId, HWND_MESSAGE, SendMessageW, WINDOW_EX_STYLE,
        WINDOW_STYLE,
    };

    const EM_GETSEL: u32 = 0x00B0;
    const EM_SETSEL: u32 = 0x00B1;
    const EM_REPLACESEL: u32 = 0x00C2;

    const MAX_TEXT_LENGTH: usize = 10_000;
    const MAX_ENDPOINT_PREFIX_CHARS: usize = 200_000;
    const CONTEXT_WINDOW_CHARS: i32 = 256;
    const MAX_CLIPBOARD_BACKUP_BYTES: usize = 32 * 1024 * 1024;
    const ES_READONLY_FLAG: i32 = 0x0800;

    static SESSION_COUNTER: AtomicU64 = AtomicU64::new(1);
    static ACTIVE_SESSION: Mutex<Option<EditableSession>> = Mutex::new(None);

    #[derive(Clone, Debug, PartialEq, Eq)]
    struct SelectionEndpointSignature {
        prefix_utf16_len: usize,
        prefix_hash: u64,
        selected_utf16_len: usize,
    }

    #[derive(Clone)]
    struct EditableSession {
        session_id: String,
        pid: u32,
        foreground_hwnd: isize,
        runtime_id: Vec<i32>,
        selected_text: String,
        before_context: String,
        after_context: String,
        before_context_units: i32,
        after_context_units: i32,
        uia_endpoint_sig: Option<SelectionEndpointSignature>,
        value_snapshot: Option<String>,
        selected_whole_field: bool,
        legacy_edit_hwnd: Option<isize>,
        legacy_edit_range: Option<(usize, usize)>,
    }

    struct ComApartment;
    impl Drop for ComApartment {
        fn drop(&mut self) {
            unsafe { CoUninitialize() };
        }
    }

    fn init_com() -> Result<ComApartment, String> {
        unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
            .ok()
            .map_err(|err| err.to_string())?;
        Ok(ComApartment)
    }

    fn next_session_id() -> String {
        let count = SESSION_COUNTER.fetch_add(1, Ordering::Relaxed);
        let pid = unsafe { GetCurrentProcessId() };
        format!("win-{pid}-{count}")
    }

    fn token_integrity_rid(token: HANDLE) -> Result<u32, String> {
        let mut needed = 0u32;
        let _ = unsafe { GetTokenInformation(token, TokenIntegrityLevel, None, 0, &mut needed) };
        if needed == 0 {
            return Err("integrity-query-failed".to_owned());
        }
        let mut buffer = vec![0u8; needed as usize];
        unsafe {
            GetTokenInformation(
                token,
                TokenIntegrityLevel,
                Some(buffer.as_mut_ptr().cast()),
                needed,
                &mut needed,
            )
            .map_err(|_| "integrity-query-failed".to_owned())?;
            let label = &*(buffer.as_ptr().cast::<TOKEN_MANDATORY_LABEL>());
            let count_ptr = GetSidSubAuthorityCount(label.Label.Sid);
            if count_ptr.is_null() || *count_ptr == 0 {
                return Err("integrity-sid-invalid".to_owned());
            }
            let rid_ptr = GetSidSubAuthority(label.Label.Sid, (*count_ptr - 1) as u32);
            if rid_ptr.is_null() {
                return Err("integrity-rid-invalid".to_owned());
            }
            Ok(*rid_ptr)
        }
    }

    /// Independent UIPI check: compare target process Integrity Level against current process.
    fn check_target_not_elevated(target_pid: u32) -> Result<(), &'static str> {
        let mut self_token = HANDLE::default();
        unsafe {
            OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut self_token)
                .map_err(|_| "focus-unavailable")?;
        }
        let self_rid = token_integrity_rid(self_token);
        let _ = unsafe { CloseHandle(self_token) };
        let Ok(self_rid) = self_rid else {
            return Err("focus-unavailable");
        };

        let target_proc =
            match unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, target_pid) } {
                Ok(handle) => handle,
                Err(_) => {
                    let err = unsafe { GetLastError() };
                    return if err == ERROR_ACCESS_DENIED {
                        Err("elevated-target")
                    } else {
                        Err("focus-unavailable")
                    };
                }
            };

        let mut target_token = HANDLE::default();
        let token_res = unsafe { OpenProcessToken(target_proc, TOKEN_QUERY, &mut target_token) };
        let _ = unsafe { CloseHandle(target_proc) };
        if token_res.is_err() {
            let err = unsafe { GetLastError() };
            return if err == ERROR_ACCESS_DENIED {
                Err("elevated-target")
            } else {
                Err("focus-unavailable")
            };
        }

        let target_rid = token_integrity_rid(target_token);
        let _ = unsafe { CloseHandle(target_token) };
        match target_rid {
            Ok(rid) if rid > self_rid => Err("elevated-target"),
            Ok(_) => Ok(()),
            Err(_) => Err("focus-unavailable"),
        }
    }

    fn query_program_name(pid: u32) -> Option<String> {
        let process =
            unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) }.ok()?;
        let mut path = [0u16; 4096];
        let mut length = path.len() as u32;
        let result = unsafe {
            QueryFullProcessImageNameW(
                process,
                PROCESS_NAME_WIN32,
                PWSTR(path.as_mut_ptr()),
                &mut length,
            )
        };
        let _ = unsafe { CloseHandle(process) };
        result.ok()?;
        let full = String::from_utf16_lossy(&path[..length as usize]);
        Some(full.rsplit('\\').next().unwrap_or(&full).to_owned())
    }

    fn read_runtime_id(element: &IUIAutomationElement) -> Option<Vec<i32>> {
        let array = unsafe { element.GetRuntimeId() }.ok()?;
        if array.is_null() {
            return None;
        }
        let read = (|| -> windows::core::Result<Vec<i32>> {
            let lower = unsafe { SafeArrayGetLBound(array, 1)? };
            let upper = unsafe { SafeArrayGetUBound(array, 1)? };
            let mut ids = Vec::with_capacity((upper - lower + 1).max(0) as usize);
            for idx in lower..=upper {
                let mut value = 0i32;
                unsafe { SafeArrayGetElement(array, &idx, (&mut value as *mut i32).cast())? };
                ids.push(value);
            }
            Ok(ids)
        })();
        let _ = unsafe { SafeArrayDestroy(array) };
        read.ok().filter(|ids| !ids.is_empty())
    }

    fn first_bounding_rect(range: &IUIAutomationTextRange) -> Option<EditableSelectionAnchor> {
        let array = unsafe { range.GetBoundingRectangles() }.ok()?;
        if array.is_null() {
            return None;
        }
        let read = (|| -> windows::core::Result<Option<EditableSelectionAnchor>> {
            let lower = unsafe { SafeArrayGetLBound(array, 1)? };
            let upper = unsafe { SafeArrayGetUBound(array, 1)? };
            if upper - lower < 3 {
                return Ok(None);
            }
            let mut rect = [0.0f64; 4];
            for (i, slot) in rect.iter_mut().enumerate() {
                unsafe {
                    SafeArrayGetElement(array, &(lower + i as i32), (slot as *mut f64).cast())?
                };
            }
            if rect[2] > 0.0 && rect[3] > 0.0 {
                Ok(Some(EditableSelectionAnchor {
                    x: rect[0],
                    y: rect[1],
                    width: rect[2],
                    height: rect[3],
                }))
            } else {
                Ok(None)
            }
        })();
        let _ = unsafe { SafeArrayDestroy(array) };
        read.ok().flatten()
    }

    fn element_anchor(element: &IUIAutomationElement) -> Option<EditableSelectionAnchor> {
        let rect = unsafe { element.CurrentBoundingRectangle() }.ok()?;
        let width = (rect.right - rect.left) as f64;
        let height = (rect.bottom - rect.top) as f64;
        if width > 0.0 && height > 0.0 {
            Some(EditableSelectionAnchor {
                x: rect.left as f64,
                y: rect.top as f64,
                width,
                height,
            })
        } else {
            None
        }
    }

    fn window_class_name(hwnd: HWND) -> Option<String> {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        if len <= 0 {
            return None;
        }
        Some(String::from_utf16_lossy(&buf[..len as usize]))
    }

    fn is_win32_edit_readonly(hwnd: HWND) -> bool {
        let style = unsafe { GetWindowLongW(hwnd, GWL_STYLE) };
        (style & ES_READONLY_FLAG) != 0
    }

    fn is_legacy_win32_edit(hwnd: HWND) -> bool {
        window_class_name(hwnd).is_some_and(|name| name.eq_ignore_ascii_case("Edit"))
    }

    fn read_context_around_range(range: &IUIAutomationTextRange) -> (String, String, i32, i32) {
        let (before, before_units) = (|| -> windows::core::Result<(String, i32)> {
            let expanded = unsafe { range.Clone()? };
            let moved = unsafe {
                expanded.MoveEndpointByUnit(
                    TextPatternRangeEndpoint_Start,
                    TextUnit_Character,
                    -CONTEXT_WINDOW_CHARS,
                )?
            };
            unsafe {
                expanded.MoveEndpointByRange(
                    TextPatternRangeEndpoint_End,
                    range,
                    TextPatternRangeEndpoint_Start,
                )?;
            }
            Ok((unsafe { expanded.GetText(-1)? }.to_string(), moved.abs()))
        })()
        .unwrap_or_default();

        let (after, after_units) = (|| -> windows::core::Result<(String, i32)> {
            let expanded = unsafe { range.Clone()? };
            let moved = unsafe {
                expanded.MoveEndpointByUnit(
                    TextPatternRangeEndpoint_End,
                    TextUnit_Character,
                    CONTEXT_WINDOW_CHARS,
                )?
            };
            unsafe {
                expanded.MoveEndpointByRange(
                    TextPatternRangeEndpoint_Start,
                    range,
                    TextPatternRangeEndpoint_End,
                )?;
            }
            Ok((unsafe { expanded.GetText(-1)? }.to_string(), moved.abs()))
        })()
        .unwrap_or_default();

        (before, after, before_units, after_units)
    }

    fn read_selection_endpoint_signature(
        text_pattern: &IUIAutomationTextPattern,
        selection: &IUIAutomationTextRange,
        selected_text: &str,
    ) -> Option<SelectionEndpointSignature> {
        let doc = unsafe { text_pattern.DocumentRange() }.ok()?;
        let start_cmp = unsafe {
            selection.CompareEndpoints(
                TextPatternRangeEndpoint_Start,
                &doc,
                TextPatternRangeEndpoint_Start,
            )
        }
        .ok()?;
        if start_cmp < 0 {
            return None;
        }
        let prefix = unsafe { doc.Clone() }.ok()?;
        unsafe {
            prefix
                .MoveEndpointByRange(
                    TextPatternRangeEndpoint_End,
                    selection,
                    TextPatternRangeEndpoint_Start,
                )
                .ok()?;
        }
        let prefix_str = unsafe { prefix.GetText((MAX_ENDPOINT_PREFIX_CHARS + 1) as i32) }
            .ok()?
            .to_string();
        let prefix_utf16_len = prefix_str.encode_utf16().count();
        if prefix_utf16_len > MAX_ENDPOINT_PREFIX_CHARS {
            return None;
        }
        Some(SelectionEndpointSignature {
            prefix_utf16_len,
            prefix_hash: fnv1a_64(prefix_str.as_bytes()),
            selected_utf16_len: selected_text.encode_utf16().count(),
        })
    }

    fn find_text_pattern(
        automation: &IUIAutomation,
        focused: &IUIAutomationElement,
        pid: u32,
    ) -> Option<(IUIAutomationElement, IUIAutomationTextPattern)> {
        let walker = unsafe { automation.ControlViewWalker() }.ok()?;
        let mut current = focused.clone();
        for depth in 0..8 {
            if depth > 0 {
                let Ok(parent) = (unsafe { walker.GetParentElement(&current) }) else {
                    break;
                };
                if unsafe { parent.CurrentProcessId() }.ok().map(|p| p as u32) != Some(pid)
                    || unsafe { parent.CurrentIsPassword() }.is_ok_and(|b| b.as_bool())
                {
                    break;
                }
                current = parent;
            }
            if let Ok(pattern) =
                unsafe { current.GetCurrentPatternAs::<IUIAutomationTextPattern>(UIA_TextPatternId) }
            {
                return Some((current, pattern));
            }
        }
        None
    }

    fn check_text_range_editable(
        focused: &IUIAutomationElement,
        text_element: &IUIAutomationElement,
        selection: &IUIAutomationTextRange,
        value_is_writable: Option<bool>,
    ) -> bool {
        if value_is_writable == Some(false) {
            return false;
        }
        if let Ok(attr) = unsafe { selection.GetAttributeValue(UIA_IsReadOnlyAttributeId) } {
            unsafe {
                if attr.Anonymous.Anonymous.vt == VT_BOOL {
                    let is_read_only = attr.Anonymous.Anonymous.Anonymous.boolVal.as_bool();
                    return !is_read_only;
                }
            }
        }
        if unsafe {
            text_element
                .GetCurrentPatternAs::<IUIAutomationTextEditPattern>(UIA_TextEditPatternId)
        }
        .is_ok()
        {
            return true;
        }
        if let Ok(tp2) = unsafe {
            text_element.GetCurrentPatternAs::<IUIAutomationTextPattern2>(UIA_TextPattern2Id)
        } {
            let mut is_active = BOOL(0);
            if unsafe { tp2.GetCaretRange(&mut is_active) }.is_ok() && is_active.as_bool() {
                return true;
            }
        }
        let control_type = unsafe { focused.CurrentControlType() }.ok();
        let is_edit_or_doc = control_type == Some(UIA_EditControlTypeId)
            || control_type == Some(UIA_ComboBoxControlTypeId)
            || control_type == Some(UIA_DocumentControlTypeId);
        if is_edit_or_doc && value_is_writable == Some(true) {
            if let Ok(raw_hwnd) = unsafe { focused.CurrentNativeWindowHandle() } {
                let hwnd = HWND(raw_hwnd.0);
                if !hwnd.0.is_null() && is_legacy_win32_edit(hwnd) && is_win32_edit_readonly(hwnd) {
                    return false;
                }
            }
            return true;
        }
        false
    }

    fn is_key_down(vk: VIRTUAL_KEY) -> bool {
        (unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000) != 0
    }

    fn make_key_input(vk: VIRTUAL_KEY, flags: KEYBD_EVENT_FLAGS) -> INPUT {
        INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: vk,
                    wScan: 0,
                    dwFlags: flags,
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        }
    }

    fn wait_and_release_modifiers() {
        for _ in 0..30 {
            if !is_key_down(VK_CONTROL)
                && !is_key_down(VK_MENU)
                && !is_key_down(VK_SHIFT)
                && !is_key_down(VK_LWIN)
                && !is_key_down(VK_RWIN)
            {
                return;
            }
            thread::sleep(Duration::from_millis(5));
        }

        let mut releases = Vec::new();
        for (vk, extended) in [
            (VK_LMENU, false),
            (VK_RMENU, true),
            (VK_LSHIFT, false),
            (VK_RSHIFT, true),
            (VK_LWIN, true),
            (VK_RWIN, true),
            (VK_LCONTROL, false),
            (VK_RCONTROL, true),
        ] {
            if is_key_down(vk) {
                let flags = if extended {
                    KEYEVENTF_KEYUP | KEYEVENTF_EXTENDEDKEY
                } else {
                    KEYEVENTF_KEYUP
                };
                releases.push(make_key_input(vk, flags));
            }
        }
        if !releases.is_empty() {
            let _ = unsafe { SendInput(&releases, std::mem::size_of::<INPUT>() as i32) };
            thread::sleep(Duration::from_millis(10));
        }
    }

    fn send_ctrl_key(letter_vk: u16) -> bool {
        let key = VIRTUAL_KEY(letter_vk);
        let inputs = [
            make_key_input(VK_CONTROL, KEYBD_EVENT_FLAGS(0)),
            make_key_input(key, KEYBD_EVENT_FLAGS(0)),
            make_key_input(key, KEYEVENTF_KEYUP),
            make_key_input(VK_CONTROL, KEYEVENTF_KEYUP),
        ];
        let sent = unsafe { SendInput(&inputs, std::mem::size_of::<INPUT>() as i32) };
        if sent != inputs.len() as u32 {
            let cleanup = [make_key_input(VK_CONTROL, KEYEVENTF_KEYUP)];
            let _ = unsafe { SendInput(&cleanup, std::mem::size_of::<INPUT>() as i32) };
            return false;
        }
        true
    }

    struct ClipboardOwnerWindow {
        hwnd: HWND,
    }

    impl ClipboardOwnerWindow {
        fn create() -> Result<Self, &'static str> {
            let class_name: Vec<u16> = "STATIC\0".encode_utf16().collect();
            let hwnd = unsafe {
                CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    PCWSTR(class_name.as_ptr()),
                    None,
                    WINDOW_STYLE(0),
                    0,
                    0,
                    0,
                    0,
                    Some(HWND_MESSAGE),
                    None,
                    None,
                    None,
                )
            }
            .map_err(|_| "clipboard-backup-failed")?;
            if hwnd.0.is_null() {
                return Err("clipboard-backup-failed");
            }
            Ok(Self { hwnd })
        }
    }

    impl Drop for ClipboardOwnerWindow {
        fn drop(&mut self) {
            let _ = unsafe { DestroyWindow(self.hwnd) };
        }
    }

    struct ClipboardGuard {
        _owner: ClipboardOwnerWindow,
    }
    impl Drop for ClipboardGuard {
        fn drop(&mut self) {
            // Drop::drop runs before field drops, so CloseClipboard() always runs before DestroyWindow().
            let _ = unsafe { CloseClipboard() };
        }
    }

    fn open_clipboard_with_retry() -> Result<ClipboardGuard, &'static str> {
        let owner = ClipboardOwnerWindow::create()?;
        for _ in 0..10 {
            if unsafe { OpenClipboard(Some(owner.hwnd)) }.is_ok() {
                return Ok(ClipboardGuard { _owner: owner });
            }
            thread::sleep(Duration::from_millis(10));
        }
        Err("clipboard-backup-failed")
    }

    fn write_backup_entries_while_open(entries: &[(u32, Vec<u8>)]) {
        for (fmt, bytes) in entries {
            if let Ok(hmem) = unsafe { GlobalAlloc(GMEM_MOVEABLE, bytes.len()) } {
                let dest = unsafe { GlobalLock(hmem) };
                if !dest.is_null() {
                    unsafe {
                        ptr::copy_nonoverlapping(
                            bytes.as_ptr(),
                            dest.cast::<u8>(),
                            bytes.len(),
                        );
                        let _ = GlobalUnlock(hmem);
                        if SetClipboardData(*fmt, Some(HANDLE(hmem.0))).is_err() {
                            let _ = GlobalFree(Some(hmem));
                        }
                    }
                } else {
                    let _ = unsafe { GlobalFree(Some(hmem)) };
                }
            }
        }
    }

    struct ClipboardBackup {
        entries: Vec<(u32, Vec<u8>)>,
    }

    fn backup_and_write_clipboard(translated: &str) -> Result<(ClipboardBackup, u32), &'static str> {
        let _guard = open_clipboard_with_retry()?;

        let mut formats = Vec::new();
        let mut fmt = 0u32;
        loop {
            fmt = unsafe { EnumClipboardFormats(fmt) };
            if fmt == 0 {
                break;
            }
            formats.push(fmt);
        }

        let copyable_formats = select_copyable_clipboard_formats(&formats)?;
        let mut entries = Vec::with_capacity(copyable_formats.len());
        let mut total_bytes = 0usize;

        for f in copyable_formats {
            let handle = unsafe { GetClipboardData(f) }.map_err(|_| "clipboard-backup-failed")?;
            if handle.is_invalid() {
                // Delayed rendering failed or returned NULL; abort before EmptyClipboard().
                return Err("clipboard-backup-failed");
            }
            let hglobal = HGLOBAL(handle.0);
            let size = unsafe { GlobalSize(hglobal) };
            if size == 0 {
                return Err("clipboard-backup-failed");
            }
            total_bytes = total_bytes.saturating_add(size);
            if total_bytes > MAX_CLIPBOARD_BACKUP_BYTES {
                return Err("clipboard-backup-failed");
            }
            let ptr = unsafe { GlobalLock(hglobal) };
            if ptr.is_null() {
                return Err("clipboard-backup-failed");
            }
            let mut bytes = vec![0u8; size];
            unsafe {
                ptr::copy_nonoverlapping(ptr.cast::<u8>(), bytes.as_mut_ptr(), size);
                let _ = GlobalUnlock(hglobal);
            }
            entries.push((f, bytes));
        }

        unsafe { EmptyClipboard() }.map_err(|_| "write-failed")?;

        let write_unicode = (|| -> Result<(), &'static str> {
            let mut utf16: Vec<u16> = translated.encode_utf16().collect();
            utf16.push(0);
            let byte_len = utf16.len() * 2;
            let hmem =
                unsafe { GlobalAlloc(GMEM_MOVEABLE, byte_len) }.map_err(|_| "write-failed")?;
            let dest = unsafe { GlobalLock(hmem) };
            if dest.is_null() {
                let _ = unsafe { GlobalFree(Some(hmem)) };
                return Err("write-failed");
            }
            unsafe {
                ptr::copy_nonoverlapping(utf16.as_ptr().cast::<u8>(), dest.cast::<u8>(), byte_len);
                let _ = GlobalUnlock(hmem);
                if SetClipboardData(CF_UNICODETEXT_ID, Some(HANDLE(hmem.0))).is_err() {
                    let _ = GlobalFree(Some(hmem));
                    return Err("write-failed");
                }
            }
            Ok(())
        })();

        if let Err(code) = write_unicode {
            // Restore original clipboard immediately while still holding the open clipboard lock.
            write_backup_entries_while_open(&entries);
            return Err(code);
        }

        // Prevent temporary translation text from entering Windows clipboard history (Win+V).
        for marker_name in [
            "ExcludeClipboardContentFromMonitorProcessing\0",
            "CanIncludeInClipboardHistory\0",
        ] {
            let wide: Vec<u16> = marker_name.encode_utf16().collect();
            let marker_fmt = unsafe { RegisterClipboardFormatW(PCWSTR(wide.as_ptr())) };
            if marker_fmt != 0 {
                if let Ok(marker_mem) = unsafe { GlobalAlloc(GMEM_MOVEABLE, 4) } {
                    let marker_ptr = unsafe { GlobalLock(marker_mem) };
                    if !marker_ptr.is_null() {
                        unsafe {
                            ptr::write_bytes(marker_ptr.cast::<u8>(), 0, 4);
                            let _ = GlobalUnlock(marker_mem);
                            if SetClipboardData(marker_fmt, Some(HANDLE(marker_mem.0))).is_err() {
                                let _ = GlobalFree(Some(marker_mem));
                            }
                        }
                    } else {
                        let _ = unsafe { GlobalFree(Some(marker_mem)) };
                    }
                }
            }
        }

        // Record sequence number while still owning the open clipboard lock to avoid any race.
        let lease_seq = unsafe { GetClipboardSequenceNumber() };
        drop(_guard);
        Ok((ClipboardBackup { entries }, lease_seq))
    }

    fn restore_clipboard_if_unchanged(backup: &ClipboardBackup, lease_seq: u32) {
        if unsafe { GetClipboardSequenceNumber() } != lease_seq {
            return;
        }
        let Ok(_guard) = open_clipboard_with_retry() else {
            return;
        };
        if unsafe { GetClipboardSequenceNumber() } != lease_seq {
            return;
        }
        if unsafe { EmptyClipboard() }.is_err() {
            return;
        }
        write_backup_entries_while_open(&backup.entries);
    }

    fn verify_session_unchanged(
        automation: &IUIAutomation,
        session: &EditableSession,
    ) -> Result<IUIAutomationElement, &'static str> {
        let fg_hwnd = unsafe { GetForegroundWindow() };
        if fg_hwnd.0 as isize != session.foreground_hwnd {
            return Err("focus-changed");
        }
        let mut fg_pid = 0u32;
        let _ = unsafe { GetWindowThreadProcessId(fg_hwnd, Some(&mut fg_pid)) };
        if fg_pid != session.pid {
            return Err("focus-changed");
        }
        let focused = unsafe { automation.GetFocusedElement() }.map_err(|_| "control-changed")?;
        if unsafe { focused.CurrentProcessId() }.ok().map(|p| p as u32) != Some(session.pid) {
            return Err("focus-changed");
        }
        let runtime_id = read_runtime_id(&focused).ok_or("control-changed")?;
        if runtime_id != session.runtime_id {
            return Err("control-changed");
        }

        if let Some(edit_hwnd) = session.legacy_edit_hwnd {
            let hwnd = HWND(edit_hwnd as *mut c_void);
            if let Some(expected_val) = &session.value_snapshot {
                let current_val = unsafe {
                    focused.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                }
                .ok()
                .and_then(|vp| unsafe { vp.CurrentValue() }.ok())
                .map(|b| b.to_string());
                if current_val.as_deref() != Some(expected_val.as_str()) {
                    return Err("content-changed");
                }
            }
            if let Some((exp_start, exp_end)) = session.legacy_edit_range {
                let mut start = 0u32;
                let mut end = 0u32;
                let _ = unsafe {
                    SendMessageW(
                        hwnd,
                        EM_GETSEL,
                        Some(WPARAM(&mut start as *mut u32 as usize)),
                        Some(LPARAM(&mut end as *mut u32 as isize)),
                    )
                };
                if start as usize != exp_start || end as usize != exp_end {
                    return Err("selection-changed");
                }
            }
            return Ok(focused);
        }

        if let Some(expected_val) = &session.value_snapshot {
            if let Ok(vp) = unsafe {
                focused.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
            } {
                if let Ok(cur) = unsafe { vp.CurrentValue() } {
                    if cur.to_string() != *expected_val {
                        return Err("content-changed");
                    }
                }
            }
        }

        let Some((_, text_pattern)) = find_text_pattern(automation, &focused, session.pid) else {
            return Err("control-changed");
        };
        let ranges = unsafe { text_pattern.GetSelection() }.map_err(|_| "selection-changed")?;
        if unsafe { ranges.Length() }.unwrap_or(0) != 1 {
            return Err("selection-changed");
        }
        let sel = unsafe { ranges.GetElement(0) }.map_err(|_| "selection-changed")?;
        let current_selected = unsafe { sel.GetText((MAX_TEXT_LENGTH + 1) as i32) }
            .map_err(|_| "content-changed")?
            .to_string();
        if current_selected != session.selected_text {
            return Err("selection-changed");
        }
        let Some(expected_sig) = &session.uia_endpoint_sig else {
            return Err("selection-changed");
        };
        let Some(current_sig) =
            read_selection_endpoint_signature(&text_pattern, &sel, &current_selected)
        else {
            return Err("selection-changed");
        };
        if &current_sig != expected_sig {
            return Err("selection-changed");
        }
        let (before, after, _, _) = read_context_around_range(&sel);
        if before != session.before_context || after != session.after_context {
            return Err("content-changed");
        }
        Ok(focused)
    }

    fn compute_expected_full_value(session: &EditableSession, translated: &str) -> Option<String> {
        let value = session.value_snapshot.as_deref()?;
        if let Some((start, end)) = session.legacy_edit_range {
            return replace_utf16_range(value, start, end, translated);
        }
        let sig = session.uia_endpoint_sig.as_ref()?;
        let end = sig.prefix_utf16_len.checked_add(sig.selected_utf16_len)?;
        let units: Vec<u16> = value.encode_utf16().collect();
        if end > units.len() {
            return None;
        }
        if String::from_utf16_lossy(&units[sig.prefix_utf16_len..end]) != session.selected_text {
            return None;
        }
        replace_utf16_range(value, sig.prefix_utf16_len, end, translated)
    }

    fn verify_write_via_uia(
        automation: &IUIAutomation,
        session: &EditableSession,
        translated: &str,
    ) -> bool {
        let Ok(focused) = (unsafe { automation.GetFocusedElement() }) else {
            return false;
        };
        let current_value = unsafe {
            focused.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        }
        .ok()
        .and_then(|vp| unsafe { vp.CurrentValue() }.ok())
        .map(|b| b.to_string());

        let expected_full_value = compute_expected_full_value(session, translated);

        let current_window = find_text_pattern(automation, &focused, session.pid).and_then(
            |(_, pattern)| {
                if session.selected_whole_field {
                    let doc = unsafe { pattern.DocumentRange() }.ok()?;
                    return Some(
                        unsafe { doc.GetText((MAX_TEXT_LENGTH + 1024) as i32) }
                            .ok()?
                            .to_string(),
                    );
                }
                let ranges = unsafe { pattern.GetSelection() }.ok()?;
                if unsafe { ranges.Length() }.ok()? != 1 {
                    return None;
                }
                let range = unsafe { ranges.GetElement(0) }.ok()?;
                let expanded = unsafe { range.Clone() }.ok()?;
                let translated_units = translated
                    .replace("\r\n", "\n")
                    .chars()
                    .count()
                    .min(i32::MAX as usize) as i32;
                let before_units = session.before_context_units.max(0);
                let after_units = session.after_context_units.max(0);
                let _ = unsafe {
                    expanded.MoveEndpointByUnit(
                        TextPatternRangeEndpoint_Start,
                        TextUnit_Character,
                        -(translated_units.saturating_add(before_units)),
                    )
                };
                let _ = unsafe {
                    expanded.MoveEndpointByUnit(
                        TextPatternRangeEndpoint_End,
                        TextUnit_Character,
                        after_units,
                    )
                };
                Some(unsafe { expanded.GetText(-1) }.ok()?.to_string())
            },
        );

        verify_write_match(
            translated,
            &session.before_context,
            &session.after_context,
            session.selected_whole_field,
            expected_full_value.as_deref(),
            current_value.as_deref(),
            current_window.as_deref(),
        )
    }

    pub fn capture() -> EditableSelectionCaptureResult {
        let fail = |code: &str| EditableSelectionCaptureResult {
            result: None,
            failure: Some(code.to_owned()),
        };

        let Ok(_apartment) = init_com() else {
            return fail("unreadable");
        };
        let Ok(automation) =
            (unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) })
        else {
            return fail("unreadable");
        };

        let fg_hwnd = unsafe { GetForegroundWindow() };
        if fg_hwnd.0.is_null() {
            return fail("focus-unavailable");
        }
        let mut fg_pid = 0u32;
        let _ = unsafe { GetWindowThreadProcessId(fg_hwnd, Some(&mut fg_pid)) };
        if fg_pid == 0 {
            return fail("focus-unavailable");
        }
        if fg_pid == unsafe { GetCurrentProcessId() } {
            return fail("own-process");
        }

        // Independent UIPI check before doing anything else.
        if let Err(code) = check_target_not_elevated(fg_pid) {
            return fail(code);
        }

        let Ok(focused) = (unsafe { automation.GetFocusedElement() }) else {
            return fail("focus-unavailable");
        };
        if unsafe { focused.CurrentProcessId() }.ok().map(|p| p as u32) != Some(fg_pid) {
            return fail("focus-unavailable");
        }
        if !unsafe { focused.CurrentIsEnabled() }.is_ok_and(|b| b.as_bool()) {
            return fail("read-only");
        }
        if unsafe { focused.CurrentIsPassword() }.is_ok_and(|b| b.as_bool()) {
            return fail("read-only");
        }
        let Some(runtime_id) = read_runtime_id(&focused) else {
            return fail("focus-unavailable");
        };

        let value_pattern = unsafe {
            focused.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
        }
        .ok();
        let value_is_writable = value_pattern
            .as_ref()
            .and_then(|vp| unsafe { vp.CurrentIsReadOnly() }.ok().map(|b| !b.as_bool()));
        if value_is_writable == Some(false) {
            return fail("read-only");
        }
        let value_snapshot = value_pattern
            .as_ref()
            .and_then(|vp| unsafe { vp.CurrentValue() }.ok().map(|b: BSTR| b.to_string()));
        let program_name = query_program_name(fg_pid);

        // Primary path: UIA TextPattern.
        if let Some((text_element, text_pattern)) = find_text_pattern(&automation, &focused, fg_pid) {
            let Ok(ranges) = (unsafe { text_pattern.GetSelection() }) else {
                return fail("unreadable");
            };
            let range_len = unsafe { ranges.Length() }.unwrap_or(0);
            if range_len > 1 {
                return fail("multi-selection");
            }
            if range_len == 0 {
                return fail("unreadable");
            }
            let Ok(mut selection_range) = (unsafe { ranges.GetElement(0) }) else {
                return fail("unreadable");
            };

            if !check_text_range_editable(&focused, &text_element, &selection_range, value_is_writable) {
                return fail("read-only");
            }

            let Ok(mut selected_text) =
                (unsafe { selection_range.GetText((MAX_TEXT_LENGTH + 1) as i32) }).map(|b| b.to_string())
            else {
                return fail("unreadable");
            };
            let mut selected_whole_field = false;

            if selected_text.is_empty() {
                // Explicitly confirmed empty selection inside editable field: check whole field before selecting all.
                let Ok(doc_range) = (unsafe { text_pattern.DocumentRange() }) else {
                    return fail("unreadable");
                };
                let Ok(doc_text) =
                    (unsafe { doc_range.GetText((MAX_TEXT_LENGTH + 1) as i32) }).map(|b| b.to_string())
                else {
                    return fail("unreadable");
                };
                if doc_text.trim().is_empty() {
                    return fail("empty");
                }
                if doc_text.encode_utf16().count() > MAX_TEXT_LENGTH {
                    return fail("too-long");
                }

                // Prefer lock-free UIA DocumentRange::Select(); fall back to SendInput(Ctrl+A) only if needed.
                let uia_select_ok = unsafe { doc_range.Select() }.is_ok();
                let mut found: Option<(IUIAutomationTextRange, String)> = None;
                let poll_selection = |attempts: usize| -> Result<Option<(IUIAutomationTextRange, String)>, &'static str> {
                    for _ in 0..attempts {
                        thread::sleep(Duration::from_millis(20));
                        if unsafe { GetForegroundWindow() }.0 != fg_hwnd.0 {
                            return Err("focus-changed");
                        }
                        let Ok(cur_doc) = (unsafe { text_pattern.DocumentRange() })
                            .and_then(|r| unsafe { r.GetText((MAX_TEXT_LENGTH + 1) as i32) })
                        else {
                            return Err("unreadable");
                        };
                        if cur_doc.to_string() != doc_text {
                            return Err("content-changed");
                        }
                        if let Ok(cur_ranges) = unsafe { text_pattern.GetSelection() } {
                            if unsafe { cur_ranges.Length() }.unwrap_or(0) == 1 {
                                if let Ok(r) = unsafe { cur_ranges.GetElement(0) } {
                                    if let Ok(txt) = unsafe { r.GetText((MAX_TEXT_LENGTH + 1) as i32) } {
                                        let s = txt.to_string();
                                        if !s.is_empty() {
                                            return Ok(Some((r, s)));
                                        }
                                    }
                                }
                            }
                        }
                    }
                    Ok(None)
                };

                if uia_select_ok {
                    match poll_selection(15) {
                        Ok(hit) => found = hit,
                        Err(code) => return fail(code),
                    }
                }
                if found.is_none() {
                    wait_and_release_modifiers();
                    if unsafe { GetForegroundWindow() }.0 != fg_hwnd.0 {
                        return fail("focus-changed");
                    }
                    if let Ok(cur_focus) = unsafe { automation.GetFocusedElement() } {
                        if read_runtime_id(&cur_focus).as_deref() != Some(runtime_id.as_slice()) {
                            return fail("control-changed");
                        }
                    } else {
                        return fail("control-changed");
                    }
                    if !send_ctrl_key(b'A' as u16) {
                        return fail("selection-unavailable");
                    }
                    match poll_selection(25) {
                        Ok(hit) => found = hit,
                        Err(code) => return fail(code),
                    }
                }

                let Some((sel_r, sel_s)) = found else {
                    return fail("selection-unavailable");
                };
                selection_range = sel_r;
                selected_text = sel_s;
                selected_whole_field = true;
            }

            if selected_text.trim().is_empty() {
                return fail("empty");
            }
            if selected_text.encode_utf16().count() > MAX_TEXT_LENGTH {
                return fail("too-long");
            }

            let Some(uia_endpoint_sig) =
                read_selection_endpoint_signature(&text_pattern, &selection_range, &selected_text)
            else {
                return fail("unreadable");
            };
            let (before_context, after_context, before_context_units, after_context_units) =
                read_context_around_range(&selection_range);
            let anchor = first_bounding_rect(&selection_range).or_else(|| element_anchor(&focused));
            let session_id = next_session_id();
            let session = EditableSession {
                session_id: session_id.clone(),
                pid: fg_pid,
                foreground_hwnd: fg_hwnd.0 as isize,
                runtime_id,
                selected_text: selected_text.clone(),
                before_context,
                after_context,
                before_context_units,
                after_context_units,
                uia_endpoint_sig: Some(uia_endpoint_sig),
                value_snapshot,
                selected_whole_field,
                legacy_edit_hwnd: None,
                legacy_edit_range: None,
            };
            if let Ok(mut slot) = ACTIVE_SESSION.lock() {
                *slot = Some(session);
            }
            return EditableSelectionCaptureResult {
                result: Some(EditableSelectionCapture {
                    session_id,
                    text: selected_text,
                    selected_whole_field,
                    anchor,
                    program_name,
                }),
                failure: None,
            };
        }

        // Fallback path: legacy single-line Win32 Edit control exposing ValuePattern without TextPattern.
        if value_is_writable == Some(true) {
            if let (Some(full_value), Ok(raw_hwnd)) =
                (value_snapshot, unsafe { focused.CurrentNativeWindowHandle() })
            {
                let edit_hwnd = HWND(raw_hwnd.0);
                if !edit_hwnd.0.is_null() && is_legacy_win32_edit(edit_hwnd) {
                    if is_win32_edit_readonly(edit_hwnd) {
                        return fail("read-only");
                    }
                    let units: Vec<u16> = full_value.encode_utf16().collect();
                    let mut start = 0u32;
                    let mut end = 0u32;
                    let _ = unsafe {
                        SendMessageW(
                            edit_hwnd,
                            EM_GETSEL,
                            Some(WPARAM(&mut start as *mut u32 as usize)),
                            Some(LPARAM(&mut end as *mut u32 as isize)),
                        )
                    };
                    let mut start_idx = (start as usize).min(units.len());
                    let mut end_idx = (end as usize).min(units.len());
                    let mut selected_whole_field = false;

                    if start_idx == end_idx {
                        if full_value.trim().is_empty() {
                            return fail("empty");
                        }
                        if units.len() > MAX_TEXT_LENGTH {
                            return fail("too-long");
                        }
                        let _ = unsafe {
                            SendMessageW(edit_hwnd, EM_SETSEL, Some(WPARAM(0)), Some(LPARAM(-1)))
                        };
                        let _ = unsafe {
                            SendMessageW(
                                edit_hwnd,
                                EM_GETSEL,
                                Some(WPARAM(&mut start as *mut u32 as usize)),
                                Some(LPARAM(&mut end as *mut u32 as isize)),
                            )
                        };
                        start_idx = (start as usize).min(units.len());
                        end_idx = (end as usize).min(units.len());
                        if end_idx <= start_idx {
                            return fail("selection-unavailable");
                        }
                        selected_whole_field = true;
                    }

                    let selected_text = String::from_utf16_lossy(&units[start_idx..end_idx]);
                    if selected_text.trim().is_empty() {
                        return fail("empty");
                    }
                    if selected_text.encode_utf16().count() > MAX_TEXT_LENGTH {
                        return fail("too-long");
                    }
                    let before_context =
                        String::from_utf16_lossy(&units[start_idx.saturating_sub(256)..start_idx]);
                    let after_context =
                        String::from_utf16_lossy(&units[end_idx..(end_idx + 256).min(units.len())]);
                    let anchor = element_anchor(&focused);
                    let session_id = next_session_id();
                    let session = EditableSession {
                        session_id: session_id.clone(),
                        pid: fg_pid,
                        foreground_hwnd: fg_hwnd.0 as isize,
                        runtime_id,
                        selected_text: selected_text.clone(),
                        before_context,
                        after_context,
                        before_context_units: 0,
                        after_context_units: 0,
                        uia_endpoint_sig: None,
                        value_snapshot: Some(full_value),
                        selected_whole_field,
                        legacy_edit_hwnd: Some(edit_hwnd.0 as isize),
                        legacy_edit_range: Some((start_idx, end_idx)),
                    };
                    if let Ok(mut slot) = ACTIVE_SESSION.lock() {
                        *slot = Some(session);
                    }
                    return EditableSelectionCaptureResult {
                        result: Some(EditableSelectionCapture {
                            session_id,
                            text: selected_text,
                            selected_whole_field,
                            anchor,
                            program_name,
                        }),
                        failure: None,
                    };
                }
            }
        }

        fail("read-only")
    }

    pub fn replace(session_id: &str, translated_text: &str) -> EditableSelectionReplaceResult {
        let reject = |code: &str| EditableSelectionReplaceResult {
            status: "rejected".to_owned(),
            failure: Some(code.to_owned()),
        };

        if session_id.is_empty() {
            return reject("session-invalid");
        }
        if translated_text.trim().is_empty() {
            return reject("empty");
        }

        let session = ACTIVE_SESSION.lock().ok().and_then(|mut slot| {
            if slot.as_ref().is_some_and(|s| s.session_id == session_id) {
                slot.take()
            } else {
                None
            }
        });
        let Some(session) = session else {
            return reject("session-invalid");
        };

        let Ok(_apartment) = init_com() else {
            return reject("unreadable");
        };
        let Ok(automation) =
            (unsafe { CoCreateInstance::<_, IUIAutomation>(&CUIAutomation, None, CLSCTX_INPROC_SERVER) })
        else {
            return reject("unreadable");
        };

        // Fast targeted write for legacy Win32 Edit via EM_REPLACESEL (wParam=1 preserves Undo).
        if let Some(edit_hwnd) = session.legacy_edit_hwnd {
            if let Err(code) = verify_session_unchanged(&automation, &session) {
                return reject(code);
            }
            let hwnd = HWND(edit_hwnd as *mut c_void);
            let mut utf16: Vec<u16> = translated_text.encode_utf16().collect();
            utf16.push(0);
            let _ = unsafe {
                SendMessageW(
                    hwnd,
                    EM_REPLACESEL,
                    Some(WPARAM(1)),
                    Some(LPARAM(utf16.as_ptr() as isize)),
                )
            };
            for _ in 0..10 {
                thread::sleep(Duration::from_millis(30));
                if verify_write_via_uia(&automation, &session, translated_text) {
                    return EditableSelectionReplaceResult {
                        status: "confirmed".to_owned(),
                        failure: None,
                    };
                }
            }
            return EditableSelectionReplaceResult {
                status: "unconfirmed".to_owned(),
                failure: Some("write-failed".to_owned()),
            };
        }

        // Pre-check before touching clipboard.
        if let Err(code) = verify_session_unchanged(&automation, &session) {
            return reject(code);
        }

        // Step 1: Wait for / release residual hotkey modifier keys BEFORE final focus check.
        wait_and_release_modifiers();

        // Step 2: Safely back up all copyable clipboard formats and write temporary translation.
        let (backup, lease_seq) = match backup_and_write_clipboard(translated_text) {
            Ok(pair) => pair,
            Err(code) => return reject(code),
        };

        // Step 3: Verify focus/control/content/selection FIRST, then check clipboard lease immediately before SendInput.
        if let Err(code) = verify_session_unchanged(&automation, &session) {
            restore_clipboard_if_unchanged(&backup, lease_seq);
            return reject(code);
        }
        if unsafe { GetClipboardSequenceNumber() } != lease_seq {
            // User copied new data after we wrote; abort paste and preserve user's new clipboard.
            return reject("clipboard-changed");
        }

        // Step 4: Send Ctrl+V immediately after final verification.
        if !send_ctrl_key(b'V' as u16) {
            restore_clipboard_if_unchanged(&backup, lease_seq);
            return reject("write-failed");
        }

        // Step 5: Poll UIA verification up to 600ms, then restore clipboard under lease guard.
        let mut confirmed = false;
        for _ in 0..12 {
            thread::sleep(Duration::from_millis(50));
            if verify_write_via_uia(&automation, &session, translated_text) {
                confirmed = true;
                break;
            }
        }
        restore_clipboard_if_unchanged(&backup, lease_seq);

        if confirmed {
            EditableSelectionReplaceResult {
                status: "confirmed".to_owned(),
                failure: None,
            }
        } else {
            EditableSelectionReplaceResult {
                status: "unconfirmed".to_owned(),
                failure: Some("write-failed".to_owned()),
            }
        }
    }

    pub fn release(session_id: &str) {
        if let Ok(mut slot) = ACTIVE_SESSION.lock() {
            if slot.as_ref().is_some_and(|s| s.session_id == session_id) {
                *slot = None;
            }
        }
    }
}

#[cfg(windows)]
pub use imp::{capture, release, replace};

#[cfg(not(windows))]
pub fn capture() -> EditableSelectionCaptureResult {
    EditableSelectionCaptureResult {
        result: None,
        failure: Some("unsupported-platform".to_owned()),
    }
}

#[cfg(not(windows))]
pub fn replace(_session_id: &str, _translated_text: &str) -> EditableSelectionReplaceResult {
    EditableSelectionReplaceResult {
        status: "rejected".to_owned(),
        failure: Some("unsupported-platform".to_owned()),
    }
}

#[cfg(not(windows))]
pub fn release(_session_id: &str) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_line_endings_and_whitespace() {
        assert_eq!(
            normalize_verification_text("  hello\r\nworld\r!  "),
            "hello\nworld\n!"
        );
    }

    #[test]
    fn verifies_whole_field_replacement() {
        assert!(verify_write_match(
            "你好\n世界",
            "",
            "",
            true,
            None,
            Some("你好\r\n世界 "),
            None
        ));
        assert!(!verify_write_match(
            "你好",
            "",
            "",
            true,
            None,
            Some("hello"),
            Some("hello")
        ));
    }

    #[test]
    fn verifies_partial_replacement_window_strictly() {
        assert!(verify_write_match(
            "世界",
            "Hello ",
            "!",
            false,
            None,
            None,
            Some("Hello 世界!")
        ));
        // Regression: nearby text already containing translation must NOT pass as confirmed.
        assert!(!verify_write_match(
            "你好",
            "",
            " 你好",
            false,
            Some("你好 你好"),
            Some("Hello 你好"),
            Some("Hello 你好")
        ));
        assert!(verify_write_match(
            "你好",
            "",
            " 你好",
            false,
            Some("你好 你好"),
            Some("你好 你好"),
            Some("你好 你好")
        ));
        // Regression: translation being a prefix of original selection must NOT pass as confirmed.
        assert!(!verify_write_match(
            "Test",
            "",
            "",
            false,
            Some("Test"),
            Some("Testing"),
            Some("Testing")
        ));
    }

    #[test]
    fn rejects_clipboard_with_uncopyable_format_even_when_other_formats_exist() {
        // CF_UNICODETEXT + CF_ENHMETAFILE must fail closed before EmptyClipboard().
        assert_eq!(
            select_copyable_clipboard_formats(&[CF_UNICODETEXT_ID, CF_ENHMETAFILE_ID]),
            Err("clipboard-backup-failed")
        );
        // CF_UNICODETEXT + private format must fail closed.
        assert_eq!(
            select_copyable_clipboard_formats(&[CF_UNICODETEXT_ID, CF_PRIVATEFIRST_ID]),
            Err("clipboard-backup-failed")
        );
        // CF_BITMAP is redundant when CF_DIB is present, so it may be skipped safely.
        assert_eq!(
            select_copyable_clipboard_formats(&[CF_DIB_ID, CF_BITMAP_ID, CF_UNICODETEXT_ID]),
            Ok(vec![CF_DIB_ID, CF_UNICODETEXT_ID])
        );
        // Standalone CF_BITMAP without DIB/DIBV5 must fail closed.
        assert_eq!(
            select_copyable_clipboard_formats(&[CF_BITMAP_ID, CF_UNICODETEXT_ID]),
            Err("clipboard-backup-failed")
        );
    }

    #[test]
    fn replaces_utf16_range_accurately() {
        assert_eq!(
            replace_utf16_range("Hello 你好", 0, 5, "你好").as_deref(),
            Some("你好 你好")
        );
        assert_eq!(replace_utf16_range("abc", 4, 5, "x"), None);
    }

    #[test]
    fn hashes_endpoint_prefix_deterministically() {
        assert_eq!(fnv1a_64(b"prefix-a"), fnv1a_64(b"prefix-a"));
        assert_ne!(fnv1a_64(b"prefix-a"), fnv1a_64(b"prefix-b"));
    }
}
