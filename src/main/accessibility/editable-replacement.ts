import {
  captureEditableSelection as nativeCaptureEditableSelection,
  releaseEditableSelection as nativeReleaseEditableSelection,
  replaceEditableSelection as nativeReplaceEditableSelection,
  type EditableSelectionAnchor,
  type EditableSelectionCaptureResult,
  type EditableSelectionReplaceResult
} from '@dictol/accessibility-native'
import { screen, type Rectangle } from 'electron'

export type {
  EditableSelectionAnchor,
  EditableSelectionCapture,
  EditableSelectionCaptureResult,
  EditableSelectionFailure,
  EditableSelectionReplaceResult,
  EditableSelectionReplaceStatus
} from '@dictol/accessibility-native'

export interface EditableReplacementPlatform {
  captureEditableSelection(): Promise<EditableSelectionCaptureResult>
  replaceEditableSelection(
    sessionId: string,
    translatedText: string
  ): Promise<EditableSelectionReplaceResult>
  releaseEditableSelection(sessionId: string): Promise<void>
}

export function isEditableReplacementSupported(): boolean {
  return process.platform === 'darwin' || process.platform === 'win32'
}

export function toDipAnchor(anchor?: EditableSelectionAnchor): Rectangle | undefined {
  if (!anchor || anchor.width <= 0 || anchor.height <= 0) return undefined
  if (process.platform !== 'win32') {
    return {
      x: Math.round(anchor.x),
      y: Math.round(anchor.y),
      width: Math.max(1, Math.round(anchor.width)),
      height: Math.max(1, Math.round(anchor.height))
    }
  }
  const topLeft = screen.screenToDipPoint({
    x: Math.floor(anchor.x),
    y: Math.floor(anchor.y)
  })
  const bottomRight = screen.screenToDipPoint({
    x: Math.ceil(anchor.x + anchor.width),
    y: Math.ceil(anchor.y + anchor.height)
  })
  return {
    x: topLeft.x,
    y: topLeft.y,
    width: Math.max(1, bottomRight.x - topLeft.x),
    height: Math.max(1, bottomRight.y - topLeft.y)
  }
}

export const defaultEditableReplacementPlatform: EditableReplacementPlatform = {
  async captureEditableSelection(): Promise<EditableSelectionCaptureResult> {
    if (!isEditableReplacementSupported()) {
      return { failure: 'unsupported-platform' }
    }
    const result = await nativeCaptureEditableSelection()
    if (result.result?.anchor) {
      return {
        result: {
          ...result.result,
          anchor: toDipAnchor(result.result.anchor)
        }
      }
    }
    return result
  },

  async replaceEditableSelection(
    sessionId: string,
    translatedText: string
  ): Promise<EditableSelectionReplaceResult> {
    if (!isEditableReplacementSupported()) {
      return { status: 'rejected', failure: 'unsupported-platform' }
    }
    return nativeReplaceEditableSelection(sessionId, translatedText)
  },

  async releaseEditableSelection(sessionId: string): Promise<void> {
    if (!isEditableReplacementSupported()) return
    await nativeReleaseEditableSelection(sessionId)
  }
}
