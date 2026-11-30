import { Notification, screen, type Rectangle } from 'electron'
import {
  SELECTION_TRANSLATION_INITIAL_HEIGHT,
  SELECTION_TRANSLATION_WIDTH,
  TRANSLATION_MAX_TEXT_LENGTH
} from '../../shared/translation'
import type { AppRuntime } from '../app-runtime'
import { clamp } from '../lib/selection-position'
import { OcrStatusWindow } from '../ocr/ocr-status-window'
import { cancelScreenshotRegion, selectScreenshotRegion } from '../ocr/screenshot-ocr'

type ScreenshotSession = { phase: 'selecting' | 'recognizing'; cancelled: boolean }

/** Owns the screenshot selector, OCR work, and translation handoff. */
export class ScreenshotTranslationAction {
  private session: ScreenshotSession | undefined
  private readonly status = new OcrStatusWindow()

  constructor(private readonly runtime: AppRuntime) {}

  dispose(): void {
    this.cancelSelection()
    if (this.session) this.session.cancelled = true
    this.status.close()
  }

  async toggleSelector(): Promise<void> {
    if (this.session) {
      this.cancelSelection()
      return
    }
    this.status.close()
    const session: ScreenshotSession = { phase: 'selecting', cancelled: false }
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
        const text = (await selection.recognize()).slice(0, TRANSLATION_MAX_TEXT_LENGTH)
        if (session.cancelled) return
        if (!text) throw new Error('没有识别到文字')
        this.status.close()
        this.runtime.actions.translation.showSelection(text, this.translationPosition(region))
      } finally {
        selection.dispose()
      }
    } catch (error) {
      if (!session.cancelled) this.notifyError(error, region)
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

  private notifyError(error: unknown, region?: Rectangle): void {
    const message = error instanceof Error ? error.message : '截图翻译失败。'
    if (region) {
      this.status.showMessage(region, message)
      return
    }
    const mainWindow = this.runtime.mainWindow
    if (mainWindow && !mainWindow.webContents.isDestroyed() && mainWindow.isVisible())
      mainWindow.webContents.send('notification:toast', { type: 'error', message })
    else new Notification({ title: '截图翻译', body: message }).show()
  }
}
