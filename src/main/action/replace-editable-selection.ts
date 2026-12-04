import { screen, type Point, type Rectangle } from 'electron'
import { TRANSLATION_MAX_TEXT_LENGTH, type TranslationLanguage } from '../../shared/translation'
import { resolveTargetLanguage } from '../../shared/translation-language'
import type { AppRuntime } from '../app-runtime'
import {
  defaultEditableReplacementPlatform,
  type EditableReplacementPlatform,
  type EditableSelectionFailure
} from '../accessibility/editable-replacement'
import { OcrStatusWindow } from '../ocr/ocr-status-window'

const UNCONFIRMED_MESSAGE = '已发送替换，但无法确认写入结果，请检查当前输入框'
const ERROR_DISPLAY_MS = 2200
const UNCONFIRMED_DISPLAY_MS = 2600

export type StatusWindowLike = {
  showProgress(anchor: Point | Rectangle, message?: string): Promise<void>
  showMessage(anchor: Point | Rectangle, message: string, durationMs?: number): void
  close(): void
}

export type ReplaceEditableSelectionDeps = {
  platform?: EditableReplacementPlatform
  statusWindow?: StatusWindowLike
  getCursorPoint?: () => Point
}

export function formatEditableReplacementFailure(failure?: EditableSelectionFailure): string {
  switch (failure) {
    case 'accessibility-not-authorized':
      return '请先在系统设置中授予 Dictol 辅助功能权限'
    case 'unsupported-platform':
      return '当前系统不支持翻译并替换'
    case 'own-process':
      return '请在外部应用的可编辑输入框中使用翻译并替换'
    case 'focus-unavailable':
      return '无法读取当前焦点输入框'
    case 'read-only':
      return '请在可编辑文本框中使用翻译并替换'
    case 'multi-selection':
      return '暂不支持同时替换多段选区'
    case 'empty':
      return '没有可翻译的文字'
    case 'too-long':
      return `选中文本超出长度限制（最多 ${TRANSLATION_MAX_TEXT_LENGTH} 字符）`
    case 'selection-unavailable':
      return '无法确认当前文本框的选区，已停止替换'
    case 'unreadable':
      return '无法可靠读取当前文本框内容'
    case 'focus-changed':
      return '前台应用已切换，已停止替换'
    case 'control-changed':
      return '焦点输入框已变化，已停止替换'
    case 'content-changed':
      return '文本框内容已变化，已停止替换'
    case 'selection-changed':
      return '文本选区已变化，已停止替换'
    case 'clipboard-backup-failed':
      return '无法安全备份当前剪贴板，已停止替换'
    case 'clipboard-changed':
      return '剪贴板已被更新，已停止替换以保留新内容'
    case 'elevated-target':
      return '目标应用权限更高，无法写入译文'
    case 'session-invalid':
    case 'write-failed':
    default:
      return '无法写入目标文本框，原文未修改'
  }
}

/** Coordinates instant in-place translation & replacement of editable field text. */
export class ReplaceEditableSelectionAction {
  private readonly platform: EditableReplacementPlatform
  private readonly status: StatusWindowLike
  private readonly getCursorPoint: () => Point
  private runId = 0
  private writing = false
  private abortController: AbortController | undefined
  private activeSessionId: string | undefined
  private nativeOperation: Promise<void> | undefined

  constructor(
    private readonly runtime: Pick<AppRuntime, 'appConfig' | 'translationService'>,
    deps: ReplaceEditableSelectionDeps = {}
  ) {
    this.platform = deps.platform ?? defaultEditableReplacementPlatform
    this.status = deps.statusWindow ?? new OcrStatusWindow()
    this.getCursorPoint = deps.getCursorPoint ?? (() => screen.getCursorScreenPoint())
  }

  async trigger(): Promise<void> {
    if (this.writing) return

    this.cancelInFlight()
    const currentRun = ++this.runId
    const controller = new AbortController()
    this.abortController = controller
    const fallbackAnchor = this.getCursorPoint()

    // Serialize native capture/release so an older slow capture can never clobber a newer session.
    while (this.nativeOperation) {
      await this.nativeOperation
      if (this.writing || currentRun !== this.runId || controller.signal.aborted) return
    }

    let finishNativeOp!: () => void
    const opPromise = new Promise<void>((resolve) => {
      finishNativeOp = resolve
    })
    this.nativeOperation = opPromise

    let captureResult
    let captureThrew = false
    try {
      captureResult = await this.platform.captureEditableSelection()
    } catch {
      captureThrew = true
    }

    if (captureThrew) {
      this.endNativeOperation(opPromise, finishNativeOp)
      if (currentRun !== this.runId || controller.signal.aborted) return
      this.clearRun(currentRun)
      this.status.showMessage(fallbackAnchor, '无法读取当前文本框内容', ERROR_DISPLAY_MS)
      return
    }

    if (currentRun !== this.runId || controller.signal.aborted) {
      if (captureResult?.result?.sessionId) {
        await this.platform.releaseEditableSelection(captureResult.result.sessionId).catch(() => {})
      }
      this.endNativeOperation(opPromise, finishNativeOp)
      return
    }

    this.endNativeOperation(opPromise, finishNativeOp)

    const capture = captureResult?.result
    if (!capture) {
      this.clearRun(currentRun)
      this.status.showMessage(
        fallbackAnchor,
        formatEditableReplacementFailure(captureResult?.failure),
        ERROR_DISPLAY_MS
      )
      return
    }

    this.activeSessionId = capture.sessionId
    const anchor: Point | Rectangle = capture.anchor ?? fallbackAnchor

    const config = this.runtime.appConfig.load()
    const targetLanguage: TranslationLanguage = resolveTargetLanguage(
      capture.text,
      config.translation.targetLanguage,
      config.translation.secondaryTargetLanguage
    )

    void this.status.showProgress(anchor, '翻译中…')

    let translatedText: string
    try {
      const result = await this.runtime.translationService.translateWithFallback({
        text: capture.text,
        sourceLanguage: 'auto',
        targetLanguage,
        signal: controller.signal
      })
      translatedText = result.text
    } catch (error) {
      if (currentRun !== this.runId || controller.signal.aborted) return
      const sessionId = this.activeSessionId
      this.clearRun(currentRun)
      if (sessionId) {
        void this.platform.releaseEditableSelection(sessionId).catch(() => {})
      }
      const message = error instanceof Error && error.message ? error.message : '翻译失败。'
      this.status.showMessage(anchor, message, ERROR_DISPLAY_MS)
      return
    }

    if (currentRun !== this.runId || controller.signal.aborted) {
      const sessionId = this.activeSessionId
      this.activeSessionId = undefined
      if (sessionId) {
        void this.platform.releaseEditableSelection(sessionId).catch(() => {})
      }
      return
    }

    const sessionId = this.activeSessionId
    if (!sessionId) {
      this.clearRun(currentRun)
      return
    }

    this.writing = true
    this.activeSessionId = undefined
    let replaceResult
    try {
      replaceResult = await this.platform.replaceEditableSelection(sessionId, translatedText)
    } catch {
      this.writing = false
      this.clearRun(currentRun)
      this.status.showMessage(anchor, UNCONFIRMED_MESSAGE, UNCONFIRMED_DISPLAY_MS)
      return
    }

    this.writing = false
    this.clearRun(currentRun)

    if (replaceResult.status === 'confirmed') {
      this.status.close()
      return
    }
    if (replaceResult.status === 'unconfirmed') {
      this.status.showMessage(anchor, UNCONFIRMED_MESSAGE, UNCONFIRMED_DISPLAY_MS)
      return
    }
    this.status.showMessage(
      anchor,
      formatEditableReplacementFailure(replaceResult.failure),
      ERROR_DISPLAY_MS
    )
  }

  dispose(): void {
    this.runId++
    this.writing = false
    this.cancelInFlight()
    this.status.close()
  }

  private cancelInFlight(): void {
    this.abortController?.abort()
    this.abortController = undefined
    const sessionId = this.activeSessionId
    this.activeSessionId = undefined
    if (sessionId) {
      const prev = this.nativeOperation
      let done!: () => void
      const opPromise = new Promise<void>((resolve) => {
        done = resolve
      })
      this.nativeOperation = opPromise
      void (async () => {
        if (prev) await prev
        await this.platform.releaseEditableSelection(sessionId).catch(() => {})
        this.endNativeOperation(opPromise, done)
      })()
    }
    this.status.close()
  }

  private endNativeOperation(opPromise: Promise<void>, finish: () => void): void {
    if (this.nativeOperation === opPromise) {
      this.nativeOperation = undefined
    }
    finish()
  }

  private clearRun(runId: number): void {
    if (this.runId !== runId) return
    this.abortController = undefined
    this.activeSessionId = undefined
  }
}
