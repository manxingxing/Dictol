export interface AccessibleText {
  text?: string
  offset?: number
  word: string
  x: number
  y: number
  width: number
  height: number
}

export interface AccessibleLookup {
  result?: AccessibleText
  failure?: string
}

export interface AccessibleSelection {
  text: string
  start: number
  end: number
  programName: string
}

export interface AccessibleSelectionLookup {
  result?: AccessibleSelection
  failure?: string
}

export type EditableSelectionFailure =
  | 'accessibility-not-authorized'
  | 'unsupported-platform'
  | 'own-process'
  | 'focus-unavailable'
  | 'read-only'
  | 'multi-selection'
  | 'empty'
  | 'too-long'
  | 'selection-unavailable'
  | 'unreadable'
  | 'focus-changed'
  | 'control-changed'
  | 'content-changed'
  | 'selection-changed'
  | 'clipboard-backup-failed'
  | 'clipboard-changed'
  | 'elevated-target'
  | 'write-failed'
  | 'session-invalid'

export type EditableSelectionReplaceStatus = 'confirmed' | 'unconfirmed' | 'rejected'

export interface EditableSelectionAnchor {
  x: number
  y: number
  width: number
  height: number
}

export interface EditableSelectionCapture {
  sessionId: string
  text: string
  selectedWholeField: boolean
  anchor?: EditableSelectionAnchor
  programName?: string
}

export interface EditableSelectionCaptureResult {
  result?: EditableSelectionCapture
  failure?: EditableSelectionFailure
}

export interface EditableSelectionReplaceResult {
  status: EditableSelectionReplaceStatus
  failure?: EditableSelectionFailure
}

/** Read the focused application's selection and bounded surrounding text. Offsets are UTF-16. */
export declare function readAccessibleSelection(
  points?: Array<{ x: number; y: number }>
): Promise<AccessibleSelectionLookup>

/** Read a word and its bounds; includeContext also returns text and its UTF-16 offset. */
export declare function readAccessibleText(
  x: number,
  y: number,
  includeContext?: boolean
): Promise<AccessibleLookup>

/** Capture editable field selection (auto-selecting whole non-empty field when caret has no selection). */
export declare function captureEditableSelection(): Promise<EditableSelectionCaptureResult>

/** Replace the previously captured editable selection after re-verifying focus, control, and content. */
export declare function replaceEditableSelection(
  sessionId: string,
  translatedText: string
): Promise<EditableSelectionReplaceResult>

/** Release any retained native resources associated with a capture session. */
export declare function releaseEditableSelection(sessionId: string): Promise<void>
