import { ipcMain, shell, type IpcMainInvokeEvent } from 'electron'

import { parseWebServerConfigInput, type WebServerStatus } from '../../shared/web-server'
import { BaseController } from './base-controller'

export class WebServerController extends BaseController {
  override mount(): void {
    ipcMain.handle('web-server:get-status', this.getStatus)
    ipcMain.handle('web-server:save-config', this.saveConfig)
    ipcMain.handle('web-server:start', this.start)
    ipcMain.handle('web-server:stop', this.stop)
    ipcMain.handle('web-server:restart', this.restart)
    ipcMain.handle('web-server:open-url', this.openUrl)

    this.runtime.webServerManager.subscribe((status) => {
      const mainWindow = this.runtime.mainWindow
      if (mainWindow && !mainWindow.webContents.isDestroyed()) {
        mainWindow.webContents.send('web-server:status-changed', status)
      }
    })
  }

  private isMainWindowSender(event: IpcMainInvokeEvent): boolean {
    return this.runtime.mainWindow?.webContents.id === event.sender.id
  }

  private readonly getStatus = (event: IpcMainInvokeEvent): WebServerStatus | null => {
    if (!this.isMainWindowSender(event)) return null
    return this.runtime.webServerManager.getStatus()
  }

  private readonly saveConfig = async (
    event: IpcMainInvokeEvent,
    rawConfig: unknown
  ): Promise<WebServerStatus | null> => {
    if (!this.isMainWindowSender(event)) return null
    const parsed = parseWebServerConfigInput(rawConfig)
    return this.runtime.webServerManager.saveConfig(parsed)
  }

  private readonly start = async (event: IpcMainInvokeEvent): Promise<WebServerStatus | null> => {
    if (!this.isMainWindowSender(event)) return null
    return this.runtime.webServerManager.start()
  }

  private readonly stop = async (event: IpcMainInvokeEvent): Promise<WebServerStatus | null> => {
    if (!this.isMainWindowSender(event)) return null
    return this.runtime.webServerManager.stop()
  }

  private readonly restart = async (event: IpcMainInvokeEvent): Promise<WebServerStatus | null> => {
    if (!this.isMainWindowSender(event)) return null
    return this.runtime.webServerManager.restart()
  }

  private readonly openUrl = async (event: IpcMainInvokeEvent, rawUrl: unknown): Promise<void> => {
    if (!this.isMainWindowSender(event)) return
    if (typeof rawUrl !== 'string') throw new Error('无效的访问地址')
    let parsed: URL
    try {
      parsed = new URL(rawUrl)
    } catch {
      throw new Error('无效的访问地址')
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('不支持的链接协议')
    }
    await shell.openExternal(parsed.href)
  }
}
