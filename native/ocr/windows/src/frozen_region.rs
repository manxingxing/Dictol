use std::cell::Cell;
use std::ffi::c_void;
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use napi::bindgen_prelude::AsyncTask;
use napi::{Env, Error, Result, Status, Task};
use napi_derive::napi;
use windows::Win32::Foundation::{
    COLORREF, HINSTANCE, HWND, LPARAM, LRESULT, POINT, RECT, SIZE, WPARAM,
};
use windows::Win32::Graphics::Gdi as gdi;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::HiDpi::{
    DPI_AWARENESS_CONTEXT, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2, GetDpiForWindow,
    SetThreadDpiAwarenessContext,
};
use windows::Win32::UI::Input::KeyboardAndMouse::{
    MOD_NOREPEAT, RegisterHotKey, ReleaseCapture, SetCapture, UnregisterHotKey, VK_ESCAPE,
};
use windows::Win32::UI::WindowsAndMessaging as win;
use windows::core::{PCWSTR, w};
use windows_capture::monitor::Monitor;

use crate::capture_ocr::WindowsOcrImage;
use crate::windows_screen_capture::{
    CaptureBounds, CaptureEngine, RawFrame, capture_monitor_image, monitor_bounds,
    parse_capture_engine,
};

const CLASS: PCWSTR = w!("DictolFrozenScreenshotRegion");
const ESCAPE_HOTKEY: i32 = 1;
const HINT: &str = "拖动框选要翻译的文字 · Esc 取消";

#[napi(object, object_from_js = false)]
pub struct FrozenScreenshotRegion {
    pub bounds: CaptureBounds,
    pub image: WindowsOcrImage,
}

#[derive(Default)]
struct Control {
    cancelled: AtomicBool,
    thread: AtomicU32,
}

static ACTIVE: Mutex<Option<Arc<Control>>> = Mutex::new(None);

pub struct SelectScreenshotTask {
    engine: CaptureEngine,
    control: Arc<Control>,
}

impl SelectScreenshotTask {
    fn clear_active(&self) {
        let mut active = ACTIVE.lock().unwrap();
        if active
            .as_ref()
            .is_some_and(|control| Arc::ptr_eq(control, &self.control))
        {
            active.take();
        }
    }
}

impl Drop for SelectScreenshotTask {
    fn drop(&mut self) {
        self.clear_active();
    }
}

impl Task for SelectScreenshotTask {
    type Output = Option<(CaptureBounds, RawFrame)>;
    type JsValue = Option<FrozenScreenshotRegion>;

    fn compute(&mut self) -> Result<Self::Output> {
        let result = select_region(self.engine, &self.control);
        self.clear_active();
        result
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output.map(|(bounds, frame)| FrozenScreenshotRegion {
            bounds,
            image: WindowsOcrImage::from_frame(frame),
        }))
    }
}

#[napi]
pub fn select_windows_screenshot_region(
    engine: Option<String>,
) -> Result<AsyncTask<SelectScreenshotTask>> {
    let engine = parse_capture_engine(engine)?;
    let mut active = ACTIVE.lock().unwrap();
    if active.is_some() {
        return Err(selection_error("截图选区已打开。"));
    }
    let control = Arc::new(Control::default());
    *active = Some(Arc::clone(&control));
    Ok(AsyncTask::new(SelectScreenshotTask { engine, control }))
}

#[napi]
pub fn cancel_screenshot_region() {
    if let Some(control) = ACTIVE.lock().unwrap().as_ref() {
        control.cancelled.store(true, Ordering::SeqCst);
        let thread = control.thread.load(Ordering::SeqCst);
        if thread != 0 {
            // Wake GetMessage without leaving a WM_QUIT on the reused Node worker.
            let _ = unsafe { win::PostThreadMessageW(thread, win::WM_NULL, WPARAM(0), LPARAM(0)) };
        }
    }
}

fn selection_error(error: impl std::fmt::Display) -> Error {
    Error::new(Status::GenericFailure, error.to_string())
}

struct DpiContext(DPI_AWARENESS_CONTEXT);
impl Drop for DpiContext {
    fn drop(&mut self) {
        if !self.0.is_invalid() {
            unsafe { SetThreadDpiAwarenessContext(self.0) };
        }
    }
}

struct WindowClass(HINSTANCE);
impl WindowClass {
    fn register() -> Result<Self> {
        let instance = HINSTANCE(
            unsafe { GetModuleHandleW(None) }
                .map_err(selection_error)?
                .0,
        );
        let cursor = unsafe { win::LoadCursorW(None, win::IDC_CROSS) }.map_err(selection_error)?;
        let class = win::WNDCLASSW {
            lpfnWndProc: Some(window_proc),
            hInstance: instance,
            hCursor: cursor,
            lpszClassName: CLASS,
            ..Default::default()
        };
        if unsafe { win::RegisterClassW(&class) } == 0 {
            return Err(selection_error(windows::core::Error::from_thread()));
        }
        Ok(Self(instance))
    }
}
impl Drop for WindowClass {
    fn drop(&mut self) {
        let _ = unsafe { win::UnregisterClassW(CLASS, Some(self.0)) };
    }
}

struct EscapeHotkey(bool);
impl Drop for EscapeHotkey {
    fn drop(&mut self) {
        if self.0 {
            let _ = unsafe { UnregisterHotKey(None, ESCAPE_HOTKEY) };
        }
    }
}

struct Overlay {
    index: usize,
    display: CaptureBounds,
    frame: Option<RawFrame>,
    anchor: Cell<Option<POINT>>,
    selection: Cell<Option<RECT>>,
    confirmed: Rc<Cell<Option<(usize, RECT)>>>,
    dismissed: Rc<Cell<bool>>,
}

struct Window {
    hwnd: HWND,
    overlay: Box<Overlay>,
}
impl Window {
    fn create(overlay: Overlay, class: &WindowClass) -> Result<Self> {
        let overlay = Box::new(overlay);
        let display = &overlay.display;
        // The HWND borrows the boxed state until DestroyWindow returns on this thread.
        let hwnd = unsafe {
            win::CreateWindowExW(
                win::WS_EX_TOPMOST | win::WS_EX_TOOLWINDOW,
                CLASS,
                w!("截图翻译"),
                win::WS_POPUP,
                display.x,
                display.y,
                display.width as i32,
                display.height as i32,
                None,
                None,
                Some(class.0),
                Some((&*overlay as *const Overlay).cast::<c_void>()),
            )
        }
        .map_err(selection_error)?;
        Ok(Self { hwnd, overlay })
    }

    fn close(&mut self) {
        if !self.hwnd.is_invalid() {
            let _ = unsafe { win::DestroyWindow(self.hwnd) };
            self.hwnd = HWND::default();
        }
    }
}
impl Drop for Window {
    fn drop(&mut self) {
        self.close();
    }
}

fn select_region(
    engine: CaptureEngine,
    control: &Control,
) -> Result<Option<(CaptureBounds, RawFrame)>> {
    let _dpi = DpiContext(unsafe {
        SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2)
    });
    let mut message = win::MSG::default();
    unsafe {
        let _ = win::PeekMessageW(&mut message, None, 0, 0, win::PM_NOREMOVE);
    }
    control
        .thread
        .store(unsafe { GetCurrentThreadId() }, Ordering::SeqCst);

    let monitors = Monitor::enumerate().map_err(selection_error)?;
    if monitors.is_empty() {
        return Err(selection_error("没有可用的显示器。"));
    }
    let confirmed = Rc::new(Cell::new(None));
    let dismissed = Rc::new(Cell::new(false));
    let mut frozen = Vec::with_capacity(monitors.len());
    for (index, monitor) in monitors.into_iter().enumerate() {
        if control.cancelled.load(Ordering::SeqCst) {
            return Ok(None);
        }
        let display = monitor_bounds(&monitor)?;
        let frame = capture_monitor_image(monitor, engine)?;
        frozen.push(Overlay {
            index,
            display,
            frame: Some(frame),
            anchor: Cell::new(None),
            selection: Cell::new(None),
            confirmed: Rc::clone(&confirmed),
            dismissed: Rc::clone(&dismissed),
        });
    }
    if control.cancelled.load(Ordering::SeqCst) {
        return Ok(None);
    }

    let class = WindowClass::register()?;
    let mut windows = frozen
        .into_iter()
        .map(|overlay| Window::create(overlay, &class))
        .collect::<Result<Vec<_>>>()?;
    let _escape = EscapeHotkey(
        unsafe { RegisterHotKey(None, ESCAPE_HOTKEY, MOD_NOREPEAT, VK_ESCAPE.0.into()) }.is_ok(),
    );

    let mut cursor = POINT::default();
    unsafe {
        let _ = win::GetCursorPos(&mut cursor);
    }
    let mut active = windows[0].hwnd;
    for window in &windows {
        let display = &window.overlay.display;
        if cursor.x >= display.x
            && cursor.x < display.x + display.width as i32
            && cursor.y >= display.y
            && cursor.y < display.y + display.height as i32
        {
            active = window.hwnd;
        }
        unsafe {
            let _ = win::ShowWindow(window.hwnd, win::SW_SHOWNOACTIVATE);
        }
    }
    unsafe {
        let _ = win::SetForegroundWindow(active);
    }

    while confirmed.get().is_none() && !dismissed.get() && !control.cancelled.load(Ordering::SeqCst)
    {
        match unsafe { win::GetMessageW(&mut message, None, 0, 0) }.0 {
            -1 => return Err(selection_error(windows::core::Error::from_thread())),
            0 => break,
            _ if dismissed.get() || control.cancelled.load(Ordering::SeqCst) => break,
            _ if message.message == win::WM_HOTKEY
                && message.wParam.0 == ESCAPE_HOTKEY as usize =>
            {
                break;
            }
            _ => unsafe {
                win::DispatchMessageW(&message);
            },
        }
    }
    for window in &mut windows {
        window.close();
    }
    if dismissed.get() || control.cancelled.load(Ordering::SeqCst) {
        return Ok(None);
    }
    let Some((index, rect)) = confirmed.get() else {
        return Ok(None);
    };
    let mut window = windows.swap_remove(index);
    drop(windows);
    let display = &window.overlay.display;
    let frame = window
        .overlay
        .frame
        .take()
        .expect("selected window owns its frozen frame");
    let crop = crop_frame(frame, rect, display);
    let bounds = CaptureBounds {
        x: display.x + rect.left,
        y: display.y + rect.top,
        width: (rect.right - rect.left) as u32,
        height: (rect.bottom - rect.top) as u32,
    };
    Ok(Some((bounds, crop)))
}

fn crop_frame(frame: RawFrame, rect: RECT, display: &CaptureBounds) -> RawFrame {
    let scale =
        |edge: i32, pixels: u32, size: u32| f64::from(edge) * f64::from(pixels) / f64::from(size);
    let x = scale(rect.left, frame.width, display.width).floor() as u32;
    let y = scale(rect.top, frame.height, display.height).floor() as u32;
    let right = scale(rect.right, frame.width, display.width).ceil() as u32;
    let bottom = scale(rect.bottom, frame.height, display.height).ceil() as u32;
    if x == 0 && y == 0 && right == frame.width && bottom == frame.height {
        frame
    } else {
        frame.copy_region(x, y, right - x, bottom - y)
    }
}

impl Overlay {
    fn point(&self, position: LPARAM) -> POINT {
        POINT {
            x: (position.0 as i16 as i32).clamp(0, self.display.width as i32),
            y: ((position.0 >> 16) as i16 as i32).clamp(0, self.display.height as i32),
        }
    }

    fn update(&self, hwnd: HWND, position: LPARAM, anchor: POINT) {
        let point = self.point(position);
        let selection = RECT {
            left: anchor.x.min(point.x),
            top: anchor.y.min(point.y),
            right: anchor.x.max(point.x),
            bottom: anchor.y.max(point.y),
        };
        let previous = self.selection.replace(Some(selection));
        // Only the interior of the old and new rectangles changes during a drag.
        for rect in previous.into_iter().chain([selection]) {
            unsafe {
                let _ = gdi::InvalidateRect(Some(hwnd), Some(&rect), false);
            }
        }
    }

    fn reset_drag(&self, hwnd: HWND) {
        if self.anchor.take().is_some() {
            self.selection.set(None);
            unsafe {
                let _ = gdi::InvalidateRect(Some(hwnd), None, false);
            }
        }
    }
}

unsafe extern "system" fn window_proc(
    hwnd: HWND,
    message: u32,
    key: WPARAM,
    data: LPARAM,
) -> LRESULT {
    if message == win::WM_NCCREATE {
        let create = unsafe { &*(data.0 as *const win::CREATESTRUCTW) };
        unsafe {
            win::SetWindowLongPtrW(hwnd, win::GWLP_USERDATA, create.lpCreateParams as isize);
        }
    }
    let overlay =
        unsafe { (win::GetWindowLongPtrW(hwnd, win::GWLP_USERDATA) as *const Overlay).as_ref() };
    let Some(overlay) = overlay else {
        return unsafe { win::DefWindowProcW(hwnd, message, key, data) };
    };
    match message {
        win::WM_PAINT => paint(hwnd, overlay),
        win::WM_ERASEBKGND => return LRESULT(1),
        win::WM_LBUTTONDOWN => unsafe {
            overlay.anchor.set(Some(overlay.point(data)));
            SetCapture(hwnd);
            let _ = gdi::InvalidateRect(Some(hwnd), None, false);
        },
        win::WM_MOUSEMOVE => {
            if let Some(anchor) = overlay.anchor.get() {
                overlay.update(hwnd, data, anchor);
            }
        }
        win::WM_LBUTTONUP => {
            if let Some(anchor) = overlay.anchor.take() {
                overlay.update(hwnd, data, anchor);
                let _ = unsafe { ReleaseCapture() };
                let rect = overlay.selection.take().expect("drag has a rectangle");
                let min_size = (5 * unsafe { GetDpiForWindow(hwnd) } as i32 + 95) / 96;
                if rect.right - rect.left >= min_size && rect.bottom - rect.top >= min_size {
                    overlay.confirmed.set(Some((overlay.index, rect)));
                } else {
                    unsafe {
                        let _ = gdi::InvalidateRect(Some(hwnd), None, false);
                    }
                }
            }
        }
        win::WM_CAPTURECHANGED => overlay.reset_drag(hwnd),
        win::WM_CANCELMODE => {
            overlay.reset_drag(hwnd);
            return unsafe { win::DefWindowProcW(hwnd, message, key, data) };
        }
        win::WM_KEYDOWN if key.0 == VK_ESCAPE.0 as usize => overlay.dismissed.set(true),
        win::WM_CLOSE | win::WM_DISPLAYCHANGE | win::WM_DPICHANGED => unsafe {
            overlay.dismissed.set(true);
            let _ =
                win::PostThreadMessageW(GetCurrentThreadId(), win::WM_NULL, WPARAM(0), LPARAM(0));
        },
        _ => return unsafe { win::DefWindowProcW(hwnd, message, key, data) },
    }
    LRESULT(0)
}

fn dip_pixels(hwnd: HWND, dip: i32) -> i32 {
    (dip * unsafe { GetDpiForWindow(hwnd) } as i32 + 48) / 96
}

fn bitmap_info(width: i32, height: i32) -> gdi::BITMAPINFO {
    gdi::BITMAPINFO {
        bmiHeader: gdi::BITMAPINFOHEADER {
            biSize: std::mem::size_of::<gdi::BITMAPINFOHEADER>() as u32,
            biWidth: width,
            biHeight: -height,
            biPlanes: 1,
            biBitCount: 32,
            biCompression: gdi::BI_RGB.0,
            ..Default::default()
        },
        ..Default::default()
    }
}

// GDI stretches one pixel for tinting. The full-size background stays in RawFrame.
struct Tint {
    dc: gdi::HDC,
    bitmap: gdi::HBITMAP,
    previous: gdi::HGDIOBJ,
}
impl Tint {
    fn new(context: gdi::HDC) -> Option<Self> {
        unsafe {
            let dc = gdi::CreateCompatibleDC(Some(context));
            if dc.is_invalid() {
                return None;
            }
            let mut bits = std::ptr::null_mut();
            match gdi::CreateDIBSection(
                Some(dc),
                &bitmap_info(1, 1),
                gdi::DIB_RGB_COLORS,
                &mut bits,
                None,
                0,
            ) {
                Ok(bitmap) => Some(Self {
                    dc,
                    bitmap,
                    previous: gdi::SelectObject(dc, bitmap.into()),
                }),
                Err(_) => {
                    let _ = gdi::DeleteDC(dc);
                    None
                }
            }
        }
    }

    fn fill(&self, dest: gdi::HDC, rect: RECT, rgb: u32, alpha: u8) {
        if rect.left >= rect.right || rect.top >= rect.bottom {
            return;
        }
        unsafe {
            // Paint the one-pixel brush through GDI so changes are ordered with AlphaBlend.
            let color = COLORREF(((rgb & 0xff) << 16) | (rgb & 0xff00) | ((rgb >> 16) & 0xff));
            let _ = gdi::SetPixelV(self.dc, 0, 0, color);
            let _ = gdi::AlphaBlend(
                dest,
                rect.left,
                rect.top,
                rect.right - rect.left,
                rect.bottom - rect.top,
                self.dc,
                0,
                0,
                1,
                1,
                gdi::BLENDFUNCTION {
                    BlendOp: 0,
                    BlendFlags: 0,
                    SourceConstantAlpha: alpha,
                    AlphaFormat: 0,
                },
            );
        }
    }
}
impl Drop for Tint {
    fn drop(&mut self) {
        unsafe {
            gdi::SelectObject(self.dc, self.previous);
            let _ = gdi::DeleteObject(self.bitmap.into());
            let _ = gdi::DeleteDC(self.dc);
        }
    }
}

fn paint(hwnd: HWND, overlay: &Overlay) {
    let mut info = gdi::PAINTSTRUCT::default();
    let context = unsafe { gdi::BeginPaint(hwnd, &mut info) };
    let frame = overlay
        .frame
        .as_ref()
        .expect("visible window owns its frozen frame");
    let width = overlay.display.width as i32;
    let height = overlay.display.height as i32;
    let src_width = frame.width as i32;
    let src_height = frame.height as i32;
    unsafe {
        gdi::StretchDIBits(
            context,
            0,
            0,
            width,
            height,
            0,
            0,
            src_width,
            src_height,
            Some(frame.pixels.as_ptr().cast()),
            &bitmap_info(src_width, src_height),
            gdi::DIB_RGB_COLORS,
            gdi::SRCCOPY,
        );
    }
    if let Some(tint) = Tint::new(context) {
        if let Some(rect) = overlay.selection.get() {
            for mask in [
                RECT {
                    left: 0,
                    top: 0,
                    right: width,
                    bottom: rect.top,
                },
                RECT {
                    left: 0,
                    top: rect.bottom,
                    right: width,
                    bottom: height,
                },
                RECT {
                    left: 0,
                    top: rect.top,
                    right: rect.left,
                    bottom: rect.bottom,
                },
                RECT {
                    left: rect.right,
                    top: rect.top,
                    right: width,
                    bottom: rect.bottom,
                },
            ] {
                tint.fill(context, mask, 0x0c1219, 51);
            }
            tint.fill(context, rect, 0xffffff, 20);
            draw_border(context, rect, dip_pixels(hwnd, 2));
        } else {
            tint.fill(
                context,
                RECT {
                    left: 0,
                    top: 0,
                    right: width,
                    bottom: height,
                },
                0x0c1219,
                51,
            );
        }
        if overlay.anchor.get().is_none() {
            draw_hint(hwnd, context, &tint, width);
        }
    }
    unsafe {
        let _ = gdi::EndPaint(hwnd, &info);
    }
}

fn draw_border(context: gdi::HDC, rect: RECT, stroke: i32) {
    let stroke_x = stroke.min(rect.right - rect.left);
    let stroke_y = stroke.min(rect.bottom - rect.top);
    unsafe {
        let brush = gdi::CreateSolidBrush(COLORREF(0x00d0c9c4));
        for edge in [
            RECT {
                bottom: rect.top + stroke_y,
                ..rect
            },
            RECT {
                top: rect.bottom - stroke_y,
                ..rect
            },
            RECT {
                right: rect.left + stroke_x,
                ..rect
            },
            RECT {
                left: rect.right - stroke_x,
                ..rect
            },
        ] {
            gdi::FillRect(context, &edge, brush);
        }
        let _ = gdi::DeleteObject(brush.into());
    }
}

fn draw_hint(hwnd: HWND, context: gdi::HDC, tint: &Tint, width: i32) {
    let text: Vec<u16> = HINT.encode_utf16().collect();
    let scale = |size| dip_pixels(hwnd, size);
    unsafe {
        let font = gdi::CreateFontW(
            -scale(13),
            0,
            0,
            0,
            gdi::FW_NORMAL.0 as i32,
            0,
            0,
            0,
            gdi::DEFAULT_CHARSET,
            gdi::OUT_DEFAULT_PRECIS,
            gdi::CLIP_DEFAULT_PRECIS,
            gdi::CLEARTYPE_QUALITY,
            0,
            w!("Segoe UI"),
        );
        let previous = gdi::SelectObject(context, font.into());
        let mut size = SIZE::default();
        let _ = gdi::GetTextExtentPoint32W(context, &text, &mut size);
        let hint_width = size.cx + 2 * scale(15);
        let left = (width - hint_width) / 2;
        let rect = RECT {
            left,
            top: scale(22),
            right: left + hint_width,
            bottom: scale(22) + size.cy + 2 * scale(9),
        };
        let clip = gdi::CreateRoundRectRgn(
            rect.left,
            rect.top,
            rect.right,
            rect.bottom,
            scale(16),
            scale(16),
        );
        let saved = gdi::SaveDC(context);
        gdi::ExtSelectClipRgn(context, Some(clip), gdi::RGN_AND);
        tint.fill(context, rect, 0x191b23, 217);
        let _ = gdi::RestoreDC(context, saved);
        let _ = gdi::DeleteObject(clip.into());
        gdi::SetBkMode(context, gdi::TRANSPARENT);
        gdi::SetTextColor(context, COLORREF(0xffffff));
        let _ = gdi::TextOutW(context, left + scale(15), rect.top + scale(9), &text);
        gdi::SelectObject(context, previous);
        let _ = gdi::DeleteObject(font.into());
    }
}

#[cfg(test)]
#[path = "../../../../tests/native/ocr/windows-frozen-region.rs"]
mod tests;
