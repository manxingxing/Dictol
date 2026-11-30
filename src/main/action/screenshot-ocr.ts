import { clipboard, Notification, screen, type Rectangle } from 'electron'
import {
  SELECTION_TRANSLATION_INITIAL_HEIGHT,
  SELECTION_TRANSLATION_WIDTH,
  TRANSLATION_MAX_TEXT_LENGTH
} from '../../shared/translation'
import type { AppRuntime } from '../app-runtime'
import { clamp } from '../lib/selection-position'
import { OcrStatusWindow } from '../ocr/ocr-status-window'
import { cancelScreenshotRegion, selectScreenshotRegion } from '../ocr/screenshot-ocr'

/** What to do with the text recognized from the selected screen region. */
export type ScreenshotOcrTarget = 'translation' | 'clipboard'

type ScreenshotSession = {
  target: ScreenshotOcrTarget
  phase: 'selecting' | 'recognizing'
  cancelled: boolean
}

const TARGET_TITLES: Record<ScreenshotOcrTarget, string> = {
  translation: '截图翻译',
  clipboard: '静默 OCR'
}

/**
 * Owns the screenshot selector and OCR work. The native selector is process-wide,
 * so every screenshot feature shares one session and is mutually exclusive.
 */
export class ScreenshotOcrAction {
  private session: ScreenshotSession | undefined
  private readonly status = new OcrStatusWindow()

  constructor(private readonly runtime: AppRuntime) {}

  dispose(): void {
    this.cancelSelection()
    if (this.session) this.session.cancelled = true
    this.status.close()
  }

  /** Starts a selection for `target`, or cancels the selection already on screen. */
  async toggle(target: ScreenshotOcrTarget): Promise<void> {
    if (this.session) {
      this.cancelSelection()
      return
    }
    this.status.close()
    const session: ScreenshotSession = { target, phase: 'selecting', cancelled: false }
    this.session = session
    const onDisplayChanged = (): void => this.cancelSelection()
    screen.on('display-added', onDisplayChanged)
    screen.on('display-removed', onDisplayChanged)
    screen.on('display-metrics-changed', onDisplayChanged)
    let region: Rectangle | undefined
    try {
      const selection = await selectScreenshotRegion(this.runtime.appConfig.load().ocr)
      if (!selection) return
      try {
        if (session.cancelled) return
        session.phase = 'recognizing'
        region =
          process.platform === 'win32'
            ? screen.screenToDipRect(null, selection.bounds)
            : selection.bounds
        await this.status.showProgress(region)
        if (session.cancelled) return
        const text = await selection.recognize()
        if (session.cancelled) return
        if (!text) throw new Error('没有识别到文字')
        this.status.close()
        this.deliver(target, text, region)
      } finally {
        selection.dispose()
      }
    } catch (error) {
      if (!session.cancelled) this.notifyError(target, error, region)
    } finally {
      screen.removeListener('display-added', onDisplayChanged)
      screen.removeListener('display-removed', onDisplayChanged)
      screen.removeListener('display-metrics-changed', onDisplayChanged)
      this.session = undefined
    }
  }

  cancelSelection(): void {
    const session = this.session
    if (session?.phase !== 'selecting' || session.cancelled) return
    session.cancelled = true
    cancelScreenshotRegion()
  }

  private deliver(target: ScreenshotOcrTarget, text: string, region: Rectangle): void {
    if (target === 'clipboard') {
      clipboard.writeText(text)
      return
    }
    this.runtime.actions.translation.showSelection(
      text.slice(0, TRANSLATION_MAX_TEXT_LENGTH),
      this.translationPosition(region)
    )
  }

  private translationPosition(region: Rectangle): { x: number; y: number } {
    const area = screen.getDisplayMatching(region).workArea
    const right = area.x + area.width
    const bottom = area.y + area.height
    const below = region.y + region.height + 8
    const height = SELECTION_TRANSLATION_INITIAL_HEIGHT
    const y = below + height <= bottom ? below : region.y - height - 8
    return {
      x: Math.round(clamp(region.x, area.x, right - SELECTION_TRANSLATION_WIDTH)),
      y: Math.round(clamp(y, area.y, bottom - height))
    }
  }

  private notifyError(target: ScreenshotOcrTarget, error: unknown, region?: Rectangle): void {
    const title = TARGET_TITLES[target]
    const message = error instanceof Error ? error.message : `${title}失败。`
    if (region) {
      this.status.showMessage(region, message)
      return
    }
    const mainWindow = this.runtime.mainWindow
    if (mainWindow && !mainWindow.webContents.isDestroyed() && mainWindow.isVisible())
      mainWindow.webContents.send('notification:toast', { type: 'error', message })
    else new Notification({ title, body: message }).show()
  }
}
