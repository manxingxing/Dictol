#[cfg(windows)]
mod ui_automation;
mod editable_replacement;

use napi::bindgen_prelude::AsyncTask;
use napi::{Env, Result, Task};
use napi_derive::napi;

#[cfg(windows)]
#[napi(object)]
pub struct AccessibleText {
    pub text: Option<String>,
    pub offset: Option<u32>,
    pub word: String,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[cfg(windows)]
#[napi(object)]
pub struct AccessibleLookup {
    pub result: Option<AccessibleText>,
    pub failure: Option<String>,
}

#[cfg(windows)]
pub struct ReadAccessibleTextTask {
    x: i32,
    y: i32,
    include_context: bool,
}

#[cfg(windows)]
impl Task for ReadAccessibleTextTask {
    type Output = AccessibleLookup;
    type JsValue = AccessibleLookup;

    fn compute(&mut self) -> Result<Self::Output> {
        match ui_automation::read_accessible_text(self.x, self.y, self.include_context) {
            Ok(Some(result)) => Ok(AccessibleLookup {
                result: Some(AccessibleText {
                    text: result.text,
                    offset: result.offset,
                    word: result.word,
                    x: result.x,
                    y: result.y,
                    width: result.width,
                    height: result.height,
                }),
                failure: None,
            }),
            Ok(None) => Ok(AccessibleLookup {
                result: None,
                failure: Some("no-text-at-point".into()),
            }),
            Err(error) => Ok(AccessibleLookup {
                result: None,
                failure: Some(format!("uia-error: {error}")),
            }),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[cfg(windows)]
#[napi(
    js_name = "readAccessibleText",
    ts_return_type = "Promise<AccessibleLookup>"
)]
pub fn read_accessible_text(
    x: f64,
    y: f64,
    include_context: Option<bool>,
) -> AsyncTask<ReadAccessibleTextTask> {
    AsyncTask::new(ReadAccessibleTextTask {
        x: x.round() as i32,
        y: y.round() as i32,
        include_context: include_context.unwrap_or(false),
    })
}

#[cfg(windows)]
#[napi(object)]
pub struct AccessibleSelection {
    pub text: String,
    pub start: u32,
    pub end: u32,
    pub program_name: String,
}

#[cfg(windows)]
#[napi(object)]
pub struct AccessibleSelectionLookup {
    pub result: Option<AccessibleSelection>,
    pub failure: Option<String>,
}

#[cfg(windows)]
pub struct ReadAccessibleSelectionTask;

#[cfg(windows)]
impl Task for ReadAccessibleSelectionTask {
    type Output = AccessibleSelectionLookup;
    type JsValue = AccessibleSelectionLookup;

    fn compute(&mut self) -> Result<Self::Output> {
        match ui_automation::read_accessible_selection() {
            Ok(Some(selection)) => Ok(AccessibleSelectionLookup {
                result: Some(AccessibleSelection {
                    text: selection.text,
                    start: selection.start,
                    end: selection.end,
                    program_name: selection.program_name,
                }),
                failure: None,
            }),
            Ok(None) => Ok(AccessibleSelectionLookup {
                result: None,
                failure: Some("selection-unavailable".into()),
            }),
            Err(error) => Ok(AccessibleSelectionLookup {
                result: None,
                failure: Some(format!("uia-error: {error}")),
            }),
        }
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[cfg(windows)]
#[napi(
    js_name = "readAccessibleSelection",
    ts_return_type = "Promise<AccessibleSelectionLookup>"
)]
pub fn read_accessible_selection() -> AsyncTask<ReadAccessibleSelectionTask> {
    AsyncTask::new(ReadAccessibleSelectionTask)
}

#[napi(object)]
pub struct EditableSelectionAnchor {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

#[napi(object)]
pub struct EditableSelectionCapture {
    pub session_id: String,
    pub text: String,
    pub selected_whole_field: bool,
    pub anchor: Option<EditableSelectionAnchor>,
    pub program_name: Option<String>,
}

#[napi(object)]
pub struct EditableSelectionCaptureResult {
    pub result: Option<EditableSelectionCapture>,
    pub failure: Option<String>,
}

#[napi(object)]
pub struct EditableSelectionReplaceResult {
    pub status: String,
    pub failure: Option<String>,
}

pub struct CaptureEditableSelectionTask;

impl Task for CaptureEditableSelectionTask {
    type Output = EditableSelectionCaptureResult;
    type JsValue = EditableSelectionCaptureResult;

    fn compute(&mut self) -> Result<Self::Output> {
        let output = editable_replacement::capture();
        Ok(EditableSelectionCaptureResult {
            result: output.result.map(|item| EditableSelectionCapture {
                session_id: item.session_id,
                text: item.text,
                selected_whole_field: item.selected_whole_field,
                anchor: item.anchor.map(|a| EditableSelectionAnchor {
                    x: a.x,
                    y: a.y,
                    width: a.width,
                    height: a.height,
                }),
                program_name: item.program_name,
            }),
            failure: output.failure,
        })
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi(
    js_name = "captureEditableSelection",
    ts_return_type = "Promise<EditableSelectionCaptureResult>"
)]
pub fn capture_editable_selection() -> AsyncTask<CaptureEditableSelectionTask> {
    AsyncTask::new(CaptureEditableSelectionTask)
}

pub struct ReplaceEditableSelectionTask {
    session_id: String,
    translated_text: String,
}

impl Task for ReplaceEditableSelectionTask {
    type Output = EditableSelectionReplaceResult;
    type JsValue = EditableSelectionReplaceResult;

    fn compute(&mut self) -> Result<Self::Output> {
        let output = editable_replacement::replace(&self.session_id, &self.translated_text);
        Ok(EditableSelectionReplaceResult {
            status: output.status,
            failure: output.failure,
        })
    }

    fn resolve(&mut self, _env: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi(
    js_name = "replaceEditableSelection",
    ts_return_type = "Promise<EditableSelectionReplaceResult>"
)]
pub fn replace_editable_selection(
    session_id: String,
    translated_text: String,
) -> AsyncTask<ReplaceEditableSelectionTask> {
    AsyncTask::new(ReplaceEditableSelectionTask {
        session_id,
        translated_text,
    })
}

pub struct ReleaseEditableSelectionTask {
    session_id: String,
}

impl Task for ReleaseEditableSelectionTask {
    type Output = ();
    type JsValue = ();

    fn compute(&mut self) -> Result<Self::Output> {
        editable_replacement::release(&self.session_id);
        Ok(())
    }

    fn resolve(&mut self, _env: Env, _output: Self::Output) -> Result<Self::JsValue> {
        Ok(())
    }
}

#[napi(
    js_name = "releaseEditableSelection",
    ts_return_type = "Promise<void>"
)]
pub fn release_editable_selection(session_id: String) -> AsyncTask<ReleaseEditableSelectionTask> {
    AsyncTask::new(ReleaseEditableSelectionTask { session_id })
}
