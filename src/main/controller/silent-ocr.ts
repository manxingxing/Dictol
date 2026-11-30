import { ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron'
import type { SilentOcrSettingResult, SilentOcrStatus } from '../../shared/ocr'
import { SILENT_OCR_SHORTCUT } from '../../shared/shortcuts'
import { BaseController } from './base-controller'

export class SilentOcrController extends BaseController {
  override mount(): void {
    ipcMain.handle('silent-ocr:status', this.getStatus)
    ipcMain.handle('silent-ocr:set-shortcut', this.setShortcut)
  }

  private acceptsSender(sender: WebContents): boolean {
    return sender.id === this.runtime.mainWindow?.webContents.id
  }

  private status(): SilentOcrStatus {
    const config = this.runtime.appConfig.load()
    return {
      shortcut: config.shortcuts.silentOcr,
      registered: this.runtime.shortcutRegister.isRegistered(SILENT_OCR_SHORTCUT)
    }
  }

  private readonly getStatus = (event: IpcMainInvokeEvent): SilentOcrStatus | null =>
    this.acceptsSender(event.sender) ? this.status() : null

  private readonly setShortcut = (
    event: IpcMainInvokeEvent,
    shortcut: unknown
  ): SilentOcrSettingResult | null => {
    if (!this.acceptsSender(event.sender)) return null
    if (typeof shortcut !== 'string' || shortcut.length > 64)
      return { ok: false, status: this.status(), error: '无效的静默 OCR 快捷键。' }
    const normalized = shortcut.trim()
    const previous = this.runtime.appConfig.load()
    if (
      normalized === previous.shortcuts.silentOcr &&
      (!normalized || this.runtime.shortcutRegister.isRegistered(SILENT_OCR_SHORTCUT))
    ) {
      return { ok: true, status: this.status() }
    }
    this.runtime.appConfig.save({
      ...previous,
      shortcuts: { ...previous.shortcuts, silentOcr: normalized }
    })
    this.runtime.restartSilentOcrShortcut()
    if (normalized && !this.runtime.shortcutRegister.isRegistered(SILENT_OCR_SHORTCUT)) {
      this.runtime.appConfig.save(previous)
      this.runtime.restartSilentOcrShortcut()
      return { ok: false, status: this.status(), error: '这个快捷键无效或已被占用。' }
    }
    if (!normalized) this.runtime.actions.screenshotOcr.cancelSelection()
    return { ok: true, status: this.status() }
  }
}
