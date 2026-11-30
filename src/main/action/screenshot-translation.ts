import { BrowserWindow, Notification, screen, type Rectangle } from 'electron'
import {
  SELECTION_TRANSLATION_INITIAL_HEIGHT,
  SELECTION_TRANSLATION_WIDTH,
  TRANSLATION_MAX_TEXT_LENGTH
} from '../../shared/translation'
import type { AppRuntime } from '../app-runtime'
import { clamp } from '../lib/selection-position'
import { cancelScreenshotRegion, selectScreenshotRegion } from '../ocr/screenshot-ocr'
import { resolveRendererUrl } from '../output-path'

type ScreenshotSession = { phase: 'selecting' | 'recognizing'; cancelled: boolean }

/** Owns the screenshot selector, OCR work, and translation handoff. */
export class ScreenshotTranslationAction {
  private session: ScreenshotSession | undefined
  private statusWindow: BrowserWindow | undefined
  private statusWindowReady: Promise<boolean> | undefined
  private statusMessagePending = false

  constructor(private readonly runtime: AppRuntime) {}

  dispose(): void {
    this.cancelSelection()
    if (this.session) this.session.cancelled = true
    this.closeStatusWindow()
  }

  async toggleSelector(): Promise<void> {
    if (this.session) {
      this.cancelSelection()
      return
    }
    this.closeStatusWindow()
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
        await this.showRecognitionProgress(region)
        if (session.cancelled) return
        const text = (await selection.recognize()).slice(0, TRANSLATION_MAX_TEXT_LENGTH)
        if (session.cancelled) return
        if (!text) throw new Error('没有识别到文字')
        this.closeStatusWindow()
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

  private async showRecognitionProgress(region: Rectangle): Promise<void> {
    try {
      this.closeStatusWindow()
      this.statusWindow = this.createStatusWindow(region)
      await this.statusWindowReady
    } catch {
      // Continue recognition if the progress window fails to open.
    }
  }

  private showStatusMessage(region: Rectangle, message: string): void {
    this.statusMessagePending = true
    let window = this.statusWindow
    if (!window || window.isDestroyed()) {
      window = this.createStatusWindow(region)
      this.statusWindow = window
    }
    if (window.isVisible()) window.hide()
    window.setBounds(this.statusBounds(region, message))
    const feedbackWindow = window
    void this.statusWindowReady?.then(async (loaded) => {
      if (!loaded || feedbackWindow.isDestroyed() || this.statusWindow !== feedbackWindow) return
      try {
        await feedbackWindow.webContents.executeJavaScript(
          `document.body.dataset.state = 'error'; document.getElementById('message').textContent = ${JSON.stringify(message)}`
        )
        if (!feedbackWindow.isDestroyed()) feedbackWindow.showInactive()
        setTimeout(() => {
          if (this.statusWindow === feedbackWindow) this.closeStatusWindow()
        }, 1000)
      } catch {
        if (this.statusWindow === feedbackWindow) this.closeStatusWindow()
      }
    })
  }

  private closeStatusWindow(): void {
    if (this.statusWindow && !this.statusWindow.isDestroyed()) this.statusWindow.destroy()
    this.statusWindow = undefined
    this.statusWindowReady = undefined
    this.statusMessagePending = false
  }

  private statusBounds(region: Rectangle, message?: string): Rectangle {
    const workArea = screen.getDisplayMatching(region).workArea
    const messageLength = message?.length ?? 0
    const needsMoreSpace = messageLength > 10
    const width = needsMoreSpace ? Math.min(360, workArea.width) : 190
    const height = needsMoreSpace
      ? Math.min(150, Math.max(64, 28 + Math.ceil(messageLength / 25) * 18))
      : 44
    return {
      x: Math.round(
        Math.max(
          workArea.x,
          Math.min(region.x + region.width / 2 - width / 2, workArea.x + workArea.width - width)
        )
      ),
      y: Math.round(
        Math.max(
          workArea.y,
          Math.min(region.y + region.height + 10, workArea.y + workArea.height - height)
        )
      ),
      width,
      height
    }
  }

  private createStatusWindow(region: Rectangle): BrowserWindow {
    const window = new BrowserWindow({
      ...this.statusBounds(region),
      show: false,
      frame: false,
      transparent: true,
      hasShadow: false,
      focusable: false,
      skipTaskbar: true,
      resizable: false,
      ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
    })
    window.setAlwaysOnTop(true, 'floating')
    if (process.platform === 'darwin') {
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true
      })
    }
    this.statusWindowReady = window
      .loadURL(resolveRendererUrl('screenshot-progress.html'))
      .then(() => {
        if (!window.isDestroyed() && this.statusWindow === window && !this.statusMessagePending)
          window.showInactive()
        return true
      })
      .catch(() => false)
    return window
  }

  private notifyError(error: unknown, region?: Rectangle): void {
    const message = error instanceof Error ? error.message : '截图翻译失败。'
    if (region) {
      this.showStatusMessage(region, message)
      return
    }
    const mainWindow = this.runtime.mainWindow
    if (mainWindow && !mainWindow.webContents.isDestroyed() && mainWindow.isVisible())
      mainWindow.webContents.send('notification:toast', { type: 'error', message })
    else new Notification({ title: '截图翻译', body: message }).show()
  }
}
