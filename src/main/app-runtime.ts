import { app, nativeTheme } from 'electron'
import type { BrowserWindow } from 'electron'
import { join } from 'node:path'

import { AppConfigStore, type AppConfig } from './app-config'
import { TranslationActions } from './action/translation'
import { ScreenshotOcrAction } from './action/screenshot-ocr'
import { ClipboardTranslationAction } from './action/clipboard-translation'
import { ReplaceEditableSelectionAction } from './action/replace-editable-selection'
import { SelectionExplanationAction } from './action/selection-explanation'
import { AiLookupService } from './ai-service'
import { TranslationService } from './translation/service'
import { BuiltInLexiconService } from './built-in-lexicon-service'
import { initDrizzleDB, type DictolDatabase, type SqliteDatabase } from './db/drizzle'
import {
  getDatabasePath,
  getDictionaryIndexRoot,
  getMigrationsPath,
  getSqliteSimpleExtensionPath
} from './db/paths'
import { DBService } from './db-service'
import { MdictResourceManager } from './mdict-resource-manager'
import { ResourceCache } from './resource-cache'
import { SelectionHookService } from './selection-hook-service'
import { ShortcutRegister } from './shortcut-register'
import { TrayManager } from './tray-manager'
import { WindowManager } from './window-manager'
import { AdBlockService } from './ad-block-service'
import { DictionaryIndexManager } from './dictionary-index-manager'
import { DictionarySearchScope } from './dictionary-search-scope'
import { WebServerManager } from './web-server-manager'
import type { DictionaryLayout } from '../shared/dictionary-layout'
import {
  CLIPBOARD_TRANSLATION_SHORTCUT,
  LOOKUP_WORD_ON_SHORTCUT,
  OCR_AI_SHORTCUT,
  OCR_DICTIONARY_SHORTCUT,
  REPLACE_EDITABLE_SELECTION_SHORTCUT,
  SCREENSHOT_TRANSLATION_SHORTCUT,
  SHOW_MAIN_WINDOW_SHORTCUT,
  SILENT_OCR_SHORTCUT,
  TRANSLATE_SELECTION_SHORTCUT
} from '../shared/shortcuts'

export type OcrLookupMode = 'dictionary' | 'ai'

type MainWindowInitializer = (mainWindow: BrowserWindow) => void

export class AppRuntime {
  private initialized = false
  private disposed = false
  db: DictolDatabase | undefined
  dbService: DBService | undefined
  private dbConnection: SqliteDatabase | undefined
  private _dictionaryIndexManager: DictionaryIndexManager | undefined
  private _mdictResourceManager: MdictResourceManager | undefined
  private mainWindowInitializer: MainWindowInitializer | undefined
  windowManager: WindowManager = new WindowManager()
  resourceCache: ResourceCache = new ResourceCache(join(app.getPath('userData'), 'resource-cache'))
  builtInLexicon: BuiltInLexiconService | undefined
  appConfig: AppConfigStore = new AppConfigStore()
  webServerManager: WebServerManager = new WebServerManager(this.appConfig, () =>
    this.resourceCache.getRootDirectory()
  )
  aiLookupService: AiLookupService = new AiLookupService(this.appConfig)
  translationService: TranslationService = new TranslationService(this.appConfig)
  selectionHookService: SelectionHookService = new SelectionHookService()
  shortcutRegister: ShortcutRegister = new ShortcutRegister()
  readonly actions = {
    explanation: new SelectionExplanationAction(this),
    translation: new TranslationActions(this),
    screenshotOcr: new ScreenshotOcrAction(this),
    clipboardTranslation: new ClipboardTranslationAction(this),
    replaceEditableSelection: new ReplaceEditableSelectionAction(this)
  }
  trayManager: TrayManager = new TrayManager(this)
  adBlockService: AdBlockService = new AdBlockService()
  dictionaryLayout: DictionaryLayout = 'single'
  dictionarySearchScope: DictionarySearchScope = new DictionarySearchScope()
  selectionDictionaryGroupId: number | undefined

  get isInitialized(): boolean {
    return this.initialized
  }

  get isDisposed(): boolean {
    return this.disposed
  }

  get mainWindow(): BrowserWindow | undefined {
    const window = this.windowManager.mainWindow
    return window && !window.isDestroyed() ? window : undefined
  }

  get mdictResourceManager(): MdictResourceManager {
    if (!this._mdictResourceManager) throw new Error('MDict 资源管理器尚未初始化')
    return this._mdictResourceManager
  }

  get dictionaryIndexManager(): DictionaryIndexManager {
    if (!this._dictionaryIndexManager) throw new Error('词典索引管理器尚未初始化')
    return this._dictionaryIndexManager
  }

  get activeDictionaryView():
    import('./web-contents-view-manager').WebContentsViewManager | undefined {
    return this.dictionaryLayout === 'aggregate'
      ? this.windowManager.aggregateDictionaryView
      : this.windowManager.dictionaryView
  }

  initDB(): void {
    const { orm, db: conn } = initDrizzleDB(
      getDatabasePath(),
      getMigrationsPath(),
      getSqliteSimpleExtensionPath()
    )
    this.db = orm
    try {
      this.builtInLexicon = new BuiltInLexiconService()
    } catch (error) {
      // Keep development and recovery builds usable when the generated asset
      // is absent. Packaged releases must include resources/ecdict/ecdict.sqlite.
      console.error(
        'Built-in ECDICT lexicon is unavailable; wordbook entries will not be enriched',
        error
      )
    }
    this._dictionaryIndexManager = new DictionaryIndexManager(orm, getDictionaryIndexRoot())
    this.dbService = new DBService(orm, this.builtInLexicon, this._dictionaryIndexManager)
    this._mdictResourceManager = new MdictResourceManager(this.dbService)
    this.dbConnection = conn
  }

  closeDB(): void {
    if (this.dbConnection) {
      this.dbConnection.close()
    }
  }

  initWindowManager(): void {
    this.ensureMainWindow()
    this.trayManager.initialize()
  }

  ensureMainWindow(): BrowserWindow {
    this.windowManager.createMainWindow()
    if (this.dictionaryLayout === 'aggregate') {
      this.windowManager.createAggregateDictionaryView()
    } else {
      this.windowManager.createDictionaryView()
    }
    const mainWindow = this.mainWindow
    if (!mainWindow) throw new Error('主窗口尚未初始化')
    return mainWindow
  }

  activateMainWindow(): void {
    const mainWindow = this.getOrCreateMainWindow()
    if (mainWindow.isMinimized()) mainWindow.restore()
    if (!mainWindow.isVisible()) mainWindow.show()
    mainWindow.focus()
    this.windowManager.focusMainWindowRenderer()
  }

  lookupSelectionInMainWindow(word: string, dictionaryId?: string): void {
    this.dictionarySearchScope.set(this.selectionDictionaryGroupId, 'search-panel')
    this.activateMainWindow()
    const mainWindow = this.mainWindow
    if (!mainWindow || mainWindow.webContents.isDestroyed()) return

    const contents = mainWindow.webContents
    const sendLookup = (): void => {
      if (!contents.isDestroyed()) {
        contents.send('app:search-request', {
          term: word,
          source: 'selection',
          ...(dictionaryId ? { dictionaryId } : {})
        })
      }
    }
    if (contents.isLoading()) contents.once('did-finish-load', sendLookup)
    else sendLookup()
  }

  setMainWindowInitializer(initializer: MainWindowInitializer): void {
    this.mainWindowInitializer = initializer
  }

  getOrCreateMainWindow(): BrowserWindow {
    const existingWindow = this.mainWindow
    if (existingWindow) return existingWindow

    const mainWindow = this.ensureMainWindow()
    if (!this.mainWindowInitializer) {
      throw new Error('主窗口初始化器尚未注册')
    }
    this.mainWindowInitializer(mainWindow)
    return mainWindow
  }

  async initialize(): Promise<void> {
    if (this.initialized) return
    if (this.disposed) throw new Error('AppRuntime 已销毁，不能重新初始化')

    const config = this.appConfig.load()
    nativeTheme.themeSource = config.themeMode === 'auto' ? 'system' : config.themeMode
    this.dictionaryLayout = config.dictionaryLayout
    this.selectionDictionaryGroupId = config.selection.dictionaryGroupId
    this.initDB()
    await this._dictionaryIndexManager!.initialize()
    this.adBlockService.initialize()
    this.initWindowManager()
    this.initSelectionHook(config)
    this.registerGlobalShortCuts(config)
    this.initialized = true
  }

  private initSelectionHook(config: AppConfig): void {
    // 划词翻译，划词取词, 划词工具栏三个功能依赖 selection hook，若都未启用，则停止 selection hook
    if (
      !config.featureFlags.lookupWordOnSelection &&
      !config.shortcuts.lookupWordOnShortcut &&
      !config.shortcuts.translateSelection
    ) {
      this.selectionHookService.stop()
      return
    }

    const capabilities = this.selectionHookService.getCapabilities()
    if (!capabilities.supported) {
      this.selectionHookService.stop()
      console.warn('Selection hook is unsupported in the current environment', capabilities)
      return
    }

    // 仅划词工具栏功能依赖 passiveMode=false，其他功能均可在 passiveMode=true 下工作
    const status = this.selectionHookService.start({
      passiveMode: !config.featureFlags.lookupWordOnSelection,
      excludedPrograms: config.selection.excludedPrograms
    })

    if (!status.running) {
      console.warn('Selection hook is unavailable; continuing without cross-app lookup')
    }
  }

  private registerGlobalShortCuts(config: AppConfig): void {
    this.registerMainWindowShortcut(config.shortcuts.showMainWindow)

    this.registerLookupWordShortCut(config.shortcuts)
    this.registerSelectionTranslationShortcut(config)
    this.registerClipboardTranslationShortcut(config)
    this.registerReplaceEditableSelectionShortcut(config)
    // On first launch IPC registers the popup handlers before enabling OCR shortcuts.
    if (this.initialized) this.registerOcrShortcuts(config)
    this.registerScreenshotTranslationShortcut(config)
    this.registerSilentOcrShortcut(config)
  }

  private registerOcrShortcuts(config: AppConfig): void {
    this.registerOcrShortcut(config, 'dictionary')
    this.registerOcrShortcut(config, 'ai')
  }

  private registerOcrShortcut(config: AppConfig, mode: OcrLookupMode): void {
    const command = mode === 'dictionary' ? OCR_DICTIONARY_SHORTCUT : OCR_AI_SHORTCUT
    this.shortcutRegister.unregister(command)
    if (!config.shortcuts[command]) return
    this.shortcutRegister.register(command, config.shortcuts[command], {
      handleShortcut: () => this.actions.explanation.lookupUnderCursor(mode)
    })
  }

  restartOcrShortcut(mode: OcrLookupMode): void {
    this.registerOcrShortcut(this.appConfig.load(), mode)
  }

  restartOcrShortcuts(): void {
    const config = this.appConfig.load()
    this.registerOcrShortcuts(config)
  }

  restartScreenshotTranslationShortcut(): void {
    this.registerScreenshotTranslationShortcut(this.appConfig.load())
  }

  private registerScreenshotTranslationShortcut(config: AppConfig): void {
    this.shortcutRegister.unregister(SCREENSHOT_TRANSLATION_SHORTCUT)
    if (!config.shortcuts.screenshotTranslation) return
    this.shortcutRegister.register(
      SCREENSHOT_TRANSLATION_SHORTCUT,
      config.shortcuts.screenshotTranslation,
      { handleShortcut: () => this.actions.screenshotOcr.toggle('translation') }
    )
  }

  restartSilentOcrShortcut(): void {
    this.registerSilentOcrShortcut(this.appConfig.load())
  }

  private registerSilentOcrShortcut(config: AppConfig): void {
    this.shortcutRegister.unregister(SILENT_OCR_SHORTCUT)
    if (!config.shortcuts.silentOcr) return
    this.shortcutRegister.register(SILENT_OCR_SHORTCUT, config.shortcuts.silentOcr, {
      handleShortcut: () => this.actions.screenshotOcr.toggle('clipboard')
    })
  }

  restartClipboardTranslationShortcut(): boolean {
    return this.registerClipboardTranslationShortcut(this.appConfig.load())
  }

  private registerClipboardTranslationShortcut(config: AppConfig): boolean {
    this.shortcutRegister.unregister(CLIPBOARD_TRANSLATION_SHORTCUT)
    if (!config.shortcuts.clipboardTranslation) return false
    return this.shortcutRegister.register(
      CLIPBOARD_TRANSLATION_SHORTCUT,
      config.shortcuts.clipboardTranslation,
      { handleShortcut: () => this.actions.clipboardTranslation.translateFromClipboard() }
    )
  }

  restartReplaceEditableSelectionShortcut(): boolean {
    return this.registerReplaceEditableSelectionShortcut(this.appConfig.load())
  }

  private registerReplaceEditableSelectionShortcut(config: AppConfig): boolean {
    this.shortcutRegister.unregister(REPLACE_EDITABLE_SELECTION_SHORTCUT)
    if (!config.shortcuts.replaceEditableSelection) return false
    return this.shortcutRegister.register(
      REPLACE_EDITABLE_SELECTION_SHORTCUT,
      config.shortcuts.replaceEditableSelection,
      { handleShortcut: () => this.actions.replaceEditableSelection.trigger() }
    )
  }

  restartMainWindowShortcut(): void {
    this.shortcutRegister.unregister(SHOW_MAIN_WINDOW_SHORTCUT)
    const config = this.appConfig.load()
    this.registerMainWindowShortcut(config.shortcuts.showMainWindow)
  }

  private registerMainWindowShortcut(shortcut: string): void {
    if (!shortcut) return
    this.shortcutRegister.register(SHOW_MAIN_WINDOW_SHORTCUT, shortcut, {
      handleShortcut: () => this.activateMainWindow()
    })
  }

  private registerLookupWordShortCut({
    lookupWordOnShortcut
  }: {
    lookupWordOnShortcut: string
  }): void {
    if (this.selectionHookService.getStatus().running && lookupWordOnShortcut) {
      this.shortcutRegister.register(
        LOOKUP_WORD_ON_SHORTCUT,
        lookupWordOnShortcut,
        this.selectionHookService
      )
    }
  }

  restartLookupWordShortcut(): void {
    this.shortcutRegister.unregister(LOOKUP_WORD_ON_SHORTCUT)
    const config = this.appConfig.load()
    this.initSelectionHook(config)
    this.registerLookupWordShortCut(config.shortcuts)
  }

  restartSelectionTranslationShortcut(): boolean {
    const config = this.appConfig.load()
    this.initSelectionHook(config)
    return this.registerSelectionTranslationShortcut(config)
  }

  private registerSelectionTranslationShortcut(config: AppConfig): boolean {
    this.shortcutRegister.unregister(TRANSLATE_SELECTION_SHORTCUT)
    if (!config.shortcuts.translateSelection || !this.selectionHookService.getStatus().running)
      return false
    return this.shortcutRegister.register(
      TRANSLATE_SELECTION_SHORTCUT,
      config.shortcuts.translateSelection,
      { handleShortcut: () => this.actions.translation.translateCurrentSelection() }
    )
  }

  restartInputServices(): void {
    this.shortcutRegister.unregister(LOOKUP_WORD_ON_SHORTCUT)
    this.shortcutRegister.unregister(TRANSLATE_SELECTION_SHORTCUT)
    this.shortcutRegister.unregister(OCR_DICTIONARY_SHORTCUT)
    this.shortcutRegister.unregister(OCR_AI_SHORTCUT)
    this.shortcutRegister.unregister(SCREENSHOT_TRANSLATION_SHORTCUT)
    this.shortcutRegister.unregister(SILENT_OCR_SHORTCUT)
    this.shortcutRegister.unregister(CLIPBOARD_TRANSLATION_SHORTCUT)
    this.shortcutRegister.unregister(REPLACE_EDITABLE_SELECTION_SHORTCUT)
    const config = this.appConfig.load()
    this.initSelectionHook(config)
    this.registerGlobalShortCuts(config)
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.shortcutRegister.unregisterAll()
    this.selectionHookService.dispose()
    this.actions.explanation.dispose()
    this.actions.clipboardTranslation.dispose()
    this.actions.replaceEditableSelection.dispose()
    this.actions.screenshotOcr.dispose()
    this.trayManager.dispose()
    this.adBlockService.dispose()
    this.windowManager.dispose()
    this.webServerManager.dispose()
    this.aiLookupService.dispose()
    this.translationService.dispose()
    this._mdictResourceManager?.dispose()
    this._mdictResourceManager = undefined
    this._dictionaryIndexManager?.dispose()
    this._dictionaryIndexManager = undefined
    this.dictionarySearchScope.clear()
    this.builtInLexicon?.dispose()
    this.builtInLexicon = undefined
    this.closeDB()
    this.db = undefined
    this.dbService = undefined
    this.dbConnection = undefined
    this.mainWindowInitializer = undefined
    this.initialized = false
  }
}

let appRunTime: AppRuntime | undefined

export function getAppRunTime(): AppRuntime {
  if (appRunTime) return appRunTime

  appRunTime = new AppRuntime()
  return appRunTime
}
