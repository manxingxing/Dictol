#[cfg(windows)]
mod capture_ocr;
#[cfg(windows)]
mod frozen_region;
#[cfg(any(windows, test))]
mod ocr;
#[cfg(windows)]
mod windows_screen_capture;
