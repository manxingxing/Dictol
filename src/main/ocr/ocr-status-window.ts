import { BrowserWindow, screen, type Point, type Rectangle } from 'electron'
import { resolveRendererUrl } from '../output-path'

/** Shows OCR progress or feedback without taking focus from the source app. */
export class OcrStatusWindow {
  private statusWindow: BrowserWindow | undefined
  private statusWindowReady: Promise<boolean> | undefined
  private statusMessagePending = false

  async showProgress(anchor: Point | Rectangle, message?: string): Promise<void> {
    try {
      this.close()
      const window = this.createStatusWindow(anchor, message)
      this.statusWindow = window
      const loaded = await this.statusWindowReady
      if (loaded && message && !window.isDestroyed() && this.statusWindow === window) {
        await window.webContents.executeJavaScript(
          `document.body.dataset.state = ''; document.getElementById('message').textContent = ${JSON.stringify(message)}`
        )
        if (!window.isDestroyed() && this.statusWindow === window && !this.statusMessagePending) {
          window.showInactive()
        }
      }
    } catch {
      // Continue work if the progress window fails to open.
    }
  }

  showMessage(anchor: Point | Rectangle, message: string, durationMs = 1000): void {
    this.statusMessagePending = true
    let window = this.statusWindow
    if (!window || window.isDestroyed()) {
      window = this.createStatusWindow(anchor, message)
      this.statusWindow = window
    }
    if (window.isVisible()) window.hide()
    window.setBounds(this.statusBounds(anchor, message))
    const feedbackWindow = window
    void this.statusWindowReady?.then(async (loaded) => {
      if (!loaded || feedbackWindow.isDestroyed() || this.statusWindow !== feedbackWindow) return
      try {
        await feedbackWindow.webContents.executeJavaScript(
          `document.body.dataset.state = 'error'; document.getElementById('message').textContent = ${JSON.stringify(message)}`
        )
        if (feedbackWindow.isDestroyed() || this.statusWindow !== feedbackWindow) return
        feedbackWindow.showInactive()
        setTimeout(() => {
          if (this.statusWindow === feedbackWindow) this.close()
        }, durationMs).unref()
      } catch {
        if (this.statusWindow === feedbackWindow) this.close()
      }
    })
  }

  close(): void {
    if (this.statusWindow && !this.statusWindow.isDestroyed()) this.statusWindow.destroy()
    this.statusWindow = undefined
    this.statusWindowReady = undefined
    this.statusMessagePending = false
  }

  private statusBounds(anchor: Point | Rectangle, message?: string): Rectangle {
    const region = 'width' in anchor ? anchor : undefined
    const workArea = region
      ? screen.getDisplayMatching(region).workArea
      : screen.getDisplayNearestPoint(anchor).workArea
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
          Math.min(
            anchor.x + (region?.width ?? 0) / 2 - width / 2,
            workArea.x + workArea.width - width
          )
        )
      ),
      y: Math.round(
        Math.max(
          workArea.y,
          Math.min(anchor.y + (region?.height ?? 0) + 10, workArea.y + workArea.height - height)
        )
      ),
      width,
      height
    }
  }

  private createStatusWindow(
    anchor: Point | Rectangle,
    customProgressMessage?: string
  ): BrowserWindow {
    const window = new BrowserWindow({
      ...this.statusBounds(anchor, customProgressMessage),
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
        if (
          !window.isDestroyed() &&
          this.statusWindow === window &&
          !this.statusMessagePending &&
          !customProgressMessage
        )
          window.showInactive()
        return true
      })
      .catch(() => {
        if (this.statusWindow === window) this.close()
        return false
      })
    return window
  }
}
