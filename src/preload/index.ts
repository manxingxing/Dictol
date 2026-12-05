import { contextBridge, ipcRenderer } from 'electron'
import type { AppMenuAction } from '../shared/app-menu'
import type { OcrConfig } from '../shared/ocr-settings'
import type { SilentOcrSettingResult, SilentOcrStatus } from '../shared/ocr'
import { createTtsPlayback, getSystemTtsVoices, onSystemTtsVoicesChanged } from './tts'
import { getMainWindowChromeMaterial } from '../shared/window-chrome'
import type { TtsConfig, TtsCredentialsStatus, TtsSaveSettingsRequest } from '../shared/tts'

import type {
  AiChatRequest,
  AiLookupPublicConfig,
  AiListModelsRequest,
  AiSaveConfigRequest,
  AiStreamEvent
} from '../shared/ai-ipc'
import type {
  DictionaryFolderImportPreview,
  DictionaryFolderImportRequest,
  DictionaryImportPreview,
  DictionaryImportRequest
} from '../shared/dictionary-import'
import type { DictionaryInfo } from '../shared/dictionary-info'
import type { MainWindowSearchRequest } from '../shared/search-request'
import type { ToastPayload } from '../shared/notification'
import type { DictionaryLayout } from '../shared/dictionary-layout'
import type { DictionaryDisplay } from '../shared/dictionary-display'
import type { EmbedBrowserHistoryNavigationRequest } from '../shared/embed-browser'
import type { ThemeMode } from '../shared/theme-mode'
import type {
  DictionarySearchScopeChange,
  DictionarySearchScopeSource
} from '../shared/dictionary-search-scope'
import type {
  DictionaryAggregateRequest,
  DictionaryLookupRequest
} from '../shared/dictionary-navigation'
import type {
  CreateDictionaryNoteRequest,
  DictionaryNoteCreationResultEvent,
  DictionaryNoteItem,
  DictionaryNoteSearchResult,
  DictionaryNoteWordGroupSearchResult,
  UpdateDictionaryNoteContentRequest
} from '../shared/dictionary-note'
import type { TouchBarPage, TouchBarState } from '../shared/touch-bar'
import type {
  ClipboardTranslationSettingResult,
  ClipboardTranslationStatus,
  ReplaceEditableSelectionShortcutResult,
  ReplaceEditableSelectionShortcutStatus,
  ScreenshotTranslationSettingResult,
  ScreenshotTranslationStatus,
  SelectionTranslationShortcutResult,
  SelectionTranslationShortcutStatus,
  TranslationEvent,
  TranslationLanguage,
  TranslationPublicConfig,
  TranslationRequest,
  TranslationSaveProviderRequest
} from '../shared/translation'
import type { WebServerConfig, WebServerStatus } from '../shared/web-server'

type ReadyDictionary = {
  id: string
  name: string
  description: string | null
  recordCount: string | null
  status: 'ready'
  indexStatus: 'building' | 'ready' | 'error' | 'needs_reindex' | 'missing'
  createdAt: string
  updatedAt: string
}

type DictionarySummary = Omit<ReadyDictionary, 'status' | 'indexStatus'> & {
  status: 'pending' | 'importing' | 'ready' | 'error'
  customCss: string
  external: boolean
  dictPath: string | null
  enabled: boolean
}

type DictionaryIndexInfo = {
  dictionaryId: string
  indexPath: string
  status: 'building' | 'ready' | 'error' | 'needs_reindex' | 'missing'
  entryCount: number | null
  termCount: number | null
  fileSize: number | null
  builtAt: string | null
}

type ImportedDictionary = {
  id: string
  name: string
  status: 'importing'
  directory: string
  files: Array<{
    id: string
    name: string
    type: 'mdx' | 'mdd'
  }>
}

type OnlineDictionaryConfig = {
  id: string
  name: string
  faviconUrl: string
  urlTemplate: string
}

type DictionaryMatch = {
  dictionaryId: string
  dictionaryName: string
  dictionaryIconUrl: string | null
}

type DictionaryEntryGroup = {
  word: string
  normalizedWord: string
  dictionaries: DictionaryMatch[]
}

type DictionarySearchResult = {
  word: string
  normalizedWord: string
  dictionaryIds: string[]
}

type DictionarySearchGroup = {
  id: string
  name: string
  dictionaryCount: number
}

type DictionaryGroupSummary = {
  id: string
  name: string
  sortOrder: number
  dictionaryIds: string[]
}

type QueryHistoryItem = {
  id: string
  term: string
  queryCount: number
  lastQueriedAt: string
}

type WordbookSummary = {
  id: string
  name: string
  isDefault: boolean
  wordCount: number
  createdAt: string
  updatedAt: string
}

type WordbookWordItem = {
  id: string
  wordbookId: string
  wordbookName: string
  word: string
  star: number
  dictionaryWord: string | null
  phonetic: string | null
  definition: string | null
  translation: string | null
  tags: WordbookTagItem[]
  createdAt: string
  updatedAt: string
}

type WordbookTagItem = { id: string; name: string }
type WordbookTagSummary = WordbookTagItem & { wordCount: number }

type WordbookExportRequest =
  | { scope: 'all' }
  | { scope: 'wordbook'; wordbookId: string }
  | { scope: 'selected'; wordIds: string[] }

type WordbookExportStatus = {
  state: 'idle' | 'exporting' | 'completed' | 'error'
  destinationPath: string | null
  error: string | null
}

type WordbookImportResult = {
  imported: number
  matched: number
  unmatched: number
  wordbookId: string
  wordbookName: string
}

type WordCaptureStatus = {
  supported: boolean
  limitation: string | null
  trusted: boolean
  registered: boolean
  shortcut: string
  lookupWordOnSelection: boolean
  selectionDictionaryGroupId: string | null
  excludedPrograms: string[]
  ocrDictionaryShortcut: string
  ocrAiShortcut: string
  ocrDictionaryRegistered: boolean
  ocrAiRegistered: boolean
  screenCapturePermission: 'granted' | 'not-granted' | 'not-required' | null
}

type WordCaptureEvent =
  { type: 'permission-required' } | { type: 'empty' } | { type: 'error'; message: string }

type WordCaptureShortcutResult = {
  ok: boolean
  status: WordCaptureStatus
  error?: string
}

type OpenInputMonitoringSettingsResult = {
  ok: boolean
  error?: string
}

type SearchPopoverItem = {
  word: string
  description: string
  recent: boolean
}

type AiStreamEventPayload = AiStreamEvent & { requestId: string }

type WordCaptureSubscriber = (event: WordCaptureEvent) => void

const wordCaptureSubscribers = new Set<WordCaptureSubscriber>()
let pendingWordCaptureEvent: WordCaptureEvent | undefined

const searchRequestSubscribers = new Set<(request: MainWindowSearchRequest) => void>()
let pendingSearchRequest: MainWindowSearchRequest | undefined
const menuActionSubscribers = new Set<(action: AppMenuAction) => void>()
const pendingMenuActions: AppMenuAction[] = []

ipcRenderer.on('app:menu-action', (_event, action: AppMenuAction) => {
  if (menuActionSubscribers.size === 0) pendingMenuActions.push(action)
  else menuActionSubscribers.forEach((subscriber) => subscriber(action))
})

ipcRenderer.on('word-capture:event', (_event, captureEvent: WordCaptureEvent) => {
  if (wordCaptureSubscribers.size === 0) {
    pendingWordCaptureEvent = captureEvent
    return
  }
  wordCaptureSubscribers.forEach((subscriber) => subscriber(captureEvent))
})

ipcRenderer.on('app:search-request', (_event, request: MainWindowSearchRequest) => {
  if (searchRequestSubscribers.size === 0) {
    pendingSearchRequest = request
    return
  }
  searchRequestSubscribers.forEach((subscriber) => subscriber(request))
})

const api = Object.freeze({
  platform: process.platform,
  mainWindowChromeMaterial: getMainWindowChromeMaterial(
    process.platform,
    process.getSystemVersion()
  ),
  selectionExplanation: Object.freeze({
    show: (word: string): void => ipcRenderer.send('selection-explanation:show-from-main', word)
  }),
  dictionaries: Object.freeze({
    list: (): Promise<DictionarySummary[]> => ipcRenderer.invoke('dictionaries:list'),
    listReady: (): Promise<ReadyDictionary[]> => ipcRenderer.invoke('dictionaries:list-ready'),
    selectFile: (): Promise<DictionaryImportPreview | null> =>
      ipcRenderer.invoke('dictionaries:select-file'),
    selectFolder: (): Promise<DictionaryFolderImportPreview | null> =>
      ipcRenderer.invoke('dictionaries:select-folder'),
    getInfo: (dictionaryId: string): Promise<DictionaryInfo> =>
      ipcRenderer.invoke('dictionaries:get-info', dictionaryId),
    getIndexInfo: (dictionaryId: string): Promise<DictionaryIndexInfo> =>
      ipcRenderer.invoke('dictionaries:get-index-info', dictionaryId),
    openIndexDirectory: (dictionaryId: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:open-index-directory', dictionaryId),
    reindex: (dictionaryId: string): Promise<DictionaryIndexInfo> =>
      ipcRenderer.invoke('dictionaries:reindex', dictionaryId),
    import: (request: DictionaryImportRequest): Promise<ImportedDictionary> =>
      ipcRenderer.invoke('dictionaries:import', request),
    importFolder: (request: DictionaryFolderImportRequest): Promise<ImportedDictionary[]> =>
      ipcRenderer.invoke('dictionaries:import-folder', request),
    delete: (dictionaryId: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:delete', dictionaryId),
    openDirectory: (dictionaryId: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:open-directory', dictionaryId),
    openBrowse: (dictionaryId: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:open-browse', dictionaryId),
    reorder: (dictionaryIds: string[]): Promise<void> =>
      ipcRenderer.invoke('dictionaries:reorder', dictionaryIds),
    updateName: (dictionaryId: string, name: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:update-name', dictionaryId, name),
    updateEnabled: (dictionaryId: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke('dictionaries:update-enabled', dictionaryId, enabled),
    openCustomCssEditor: (dictionaryId: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:open-custom-css-editor', dictionaryId),
    updateCustomCss: (dictionaryId: string, customCss: string): Promise<void> =>
      ipcRenderer.invoke('dictionaries:update-custom-css', dictionaryId, customCss),
    groups: Object.freeze({
      list: (): Promise<DictionaryGroupSummary[]> => ipcRenderer.invoke('dictionary-groups:list'),
      create: (name: string): Promise<DictionaryGroupSummary> =>
        ipcRenderer.invoke('dictionary-groups:create', name),
      updateName: (groupId: string, name: string): Promise<void> =>
        ipcRenderer.invoke('dictionary-groups:update-name', groupId, name),
      delete: (groupId: string): Promise<void> =>
        ipcRenderer.invoke('dictionary-groups:delete', groupId),
      updateMembers: (groupId: string, dictionaryIds: string[]): Promise<void> =>
        ipcRenderer.invoke('dictionary-groups:update-members', groupId, dictionaryIds)
    })
  }),
  onlineDictionaries: Object.freeze({
    list: (): Promise<OnlineDictionaryConfig[]> => ipcRenderer.invoke('online-dictionaries:list'),
    add: (input: Omit<OnlineDictionaryConfig, 'id'>): Promise<OnlineDictionaryConfig> =>
      ipcRenderer.invoke('online-dictionaries:add', input),
    remove: (id: string): Promise<void> => ipcRenderer.invoke('online-dictionaries:remove', id),
    reorder: (ids: string[]): Promise<void> =>
      ipcRenderer.invoke('online-dictionaries:reorder', ids)
  }),
  entries: Object.freeze({
    search: (
      prefix: string,
      limit?: number,
      groupId?: string | null
    ): Promise<DictionarySearchResult[]> =>
      ipcRenderer.invoke('dictionary-entries:search', prefix, limit, groupId),
    lookup: (term: string, groupId?: string | null): Promise<DictionaryEntryGroup | null> =>
      ipcRenderer.invoke('dictionary-entries:lookup', term, groupId),
    listGroups: (): Promise<DictionarySearchGroup[]> =>
      ipcRenderer.invoke('dictionary-entries:list-groups')
  }),
  dictionarySearchScope: Object.freeze({
    get: (): Promise<string | null> => ipcRenderer.invoke('dictionary-search-scope:get'),
    set: (groupId: string | null, source: DictionarySearchScopeSource): Promise<string | null> =>
      ipcRenderer.invoke('dictionary-search-scope:set', groupId, source),
    onChanged: (callback: (change: DictionarySearchScopeChange) => void): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        change: DictionarySearchScopeChange
      ): void => callback(change)
      ipcRenderer.on('dictionary-search-scope:changed', listener)
      return () => ipcRenderer.removeListener('dictionary-search-scope:changed', listener)
    }
  }),
  history: Object.freeze({
    list: (): Promise<QueryHistoryItem[]> => ipcRenderer.invoke('query-history:list'),
    record: (term: string): Promise<void> => ipcRenderer.invoke('query-history:record', term),
    clear: (): Promise<void> => ipcRenderer.invoke('query-history:clear'),
    onChanged: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('query-history:changed', listener)
      return () => ipcRenderer.removeListener('query-history:changed', listener)
    }
  }),
  wordbooks: Object.freeze({
    list: (): Promise<WordbookSummary[]> => ipcRenderer.invoke('wordbooks:list'),
    create: (name: string): Promise<WordbookSummary> =>
      ipcRenderer.invoke('wordbooks:create', name),
    listWords: (
      wordbookId?: string,
      page = 1,
      pageSize = 25,
      tagId?: string | null,
      keyword?: string
    ) => ipcRenderer.invoke('wordbooks:list-words', wordbookId, page, pageSize, tagId, keyword),
    addWord: (word: string, star?: number): Promise<WordbookWordItem> =>
      ipcRenderer.invoke('wordbooks:add-word', word, star),
    importWords: (text: string, wordbookId?: string): Promise<WordbookImportResult> =>
      ipcRenderer.invoke('wordbooks:import-words', text, wordbookId),
    toggleStar: (word: string): Promise<void> => ipcRenderer.invoke('wordbooks:toggle-star', word),
    unStarWord: (word: string): Promise<void> => ipcRenderer.invoke('wordbooks:unstar-word', word),
    isStarred: (word: string): Promise<boolean> => ipcRenderer.invoke('wordbooks:is-starred', word),
    updateStar: (word: string, star: number): Promise<void> =>
      ipcRenderer.invoke('wordbooks:update-star', word, star),
    moveWords: (wordIds: string[], destinationWordbookId: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:move-words', wordIds, destinationWordbookId),
    export: (
      request: WordbookExportRequest,
      directoryPath: string
    ): Promise<{ started: boolean }> =>
      ipcRenderer.invoke('wordbooks:export', request, directoryPath),
    getExportStatus: (): Promise<WordbookExportStatus> =>
      ipcRenderer.invoke('wordbooks:export-status'),
    onExportStatus: (callback: (status: WordbookExportStatus) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: WordbookExportStatus): void =>
        callback(status)
      ipcRenderer.on('wordbooks:export-status-changed', listener)
      return () => ipcRenderer.removeListener('wordbooks:export-status-changed', listener)
    },
    selectDirectory: (): Promise<string | null> => ipcRenderer.invoke('wordbooks:select-directory'),
    deleteWordbook: (wordbookId: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:delete', wordbookId),
    renameWordbook: (wordbookId: string, name: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:rename', wordbookId, name),
    listTags: (): Promise<WordbookTagSummary[]> => ipcRenderer.invoke('wordbooks:list-tags'),
    createTag: (name: string): Promise<WordbookTagItem> =>
      ipcRenderer.invoke('wordbooks:create-tag', name),
    renameTag: (tagId: string, name: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:rename-tag', tagId, name),
    deleteTag: (tagId: string): Promise<void> => ipcRenderer.invoke('wordbooks:delete-tag', tagId),
    setWordTags: (wordId: string, tagIds: string[]): Promise<void> =>
      ipcRenderer.invoke('wordbooks:set-word-tags', wordId, tagIds),
    addTagToWords: (wordIds: string[], tagId: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:add-tag-to-words', wordIds, tagId),
    removeTagFromWords: (wordIds: string[], tagId: string): Promise<void> =>
      ipcRenderer.invoke('wordbooks:remove-tag-from-words', wordIds, tagId)
  }),
  dictionaryNotes: Object.freeze({
    search: (query: string, page: number, pageSize: number): Promise<DictionaryNoteSearchResult> =>
      ipcRenderer.invoke('dictionary-notes:search', query, page, pageSize),
    searchByWord: (
      query: string,
      page: number,
      pageSize: number
    ): Promise<DictionaryNoteWordGroupSearchResult> =>
      ipcRenderer.invoke('dictionary-notes:search-by-word', query, page, pageSize),
    listByTerm: (term: string): Promise<DictionaryNoteItem[]> =>
      ipcRenderer.invoke('dictionary-notes:list-by-term', term),
    countByTerm: (term: string): Promise<number> =>
      ipcRenderer.invoke('dictionary-notes:count-by-term', term),
    onCreationResult: (
      callback: (payload: DictionaryNoteCreationResultEvent) => void
    ): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        payload: DictionaryNoteCreationResultEvent
      ): void => callback(payload)
      ipcRenderer.on('note-creation-result', listener)
      return () => ipcRenderer.removeListener('note-creation-result', listener)
    },
    create: (input: CreateDictionaryNoteRequest): Promise<DictionaryNoteItem> =>
      ipcRenderer.invoke('dictionary-notes:create', input),
    updateContent: (noteId: string, content: UpdateDictionaryNoteContentRequest): Promise<void> =>
      ipcRenderer.invoke('dictionary-notes:update-content', noteId, content),
    delete: (noteId: string): Promise<void> => ipcRenderer.invoke('dictionary-notes:delete', noteId)
  }),
  app: Object.freeze({
    getVersion: (): Promise<string | null> => ipcRenderer.invoke('app:get-version'),
    isMainWindowFocused: (): Promise<boolean> => ipcRenderer.invoke('app:is-main-window-focused'),
    getAggregateLayout: (): Promise<'vertical' | 'horizontal' | null> =>
      ipcRenderer.invoke('app:get-aggregate-layout'),
    saveAggregateLayout: (
      layout: 'vertical' | 'horizontal'
    ): Promise<'vertical' | 'horizontal' | null> =>
      ipcRenderer.invoke('app:save-aggregate-layout', layout),
    getRunningDictionaryLayout: (): Promise<DictionaryLayout | null> =>
      ipcRenderer.invoke('app:get-running-dictionary-layout'),
    getDictionaryLayout: (): Promise<DictionaryLayout | null> =>
      ipcRenderer.invoke('app:get-dictionary-layout'),
    saveDictionaryLayout: (layout: DictionaryLayout): Promise<DictionaryLayout | null> =>
      ipcRenderer.invoke('app:save-dictionary-layout', layout),
    getDictionaryDisplay: (): Promise<DictionaryDisplay | null> =>
      ipcRenderer.invoke('app:get-dictionary-display'),
    saveDictionaryDisplay: (display: DictionaryDisplay): Promise<DictionaryDisplay | null> =>
      ipcRenderer.invoke('app:save-dictionary-display', display),
    getThemeMode: (): Promise<ThemeMode | null> => ipcRenderer.invoke('app:get-theme-mode'),
    saveThemeMode: (themeMode: ThemeMode): Promise<ThemeMode | null> =>
      ipcRenderer.invoke('app:save-theme-mode', themeMode),
    getResourceCacheSize: (): Promise<number> => ipcRenderer.invoke('app:get-resource-cache-size'),
    clearResourceCache: (): Promise<void> => ipcRenderer.invoke('app:clear-resource-cache'),
    openResourceCacheDirectory: (): Promise<void> =>
      ipcRenderer.invoke('app:open-resource-cache-directory'),
    getViewCacheSize: (): Promise<number> => ipcRenderer.invoke('app:get-view-cache-size'),
    clearViewCache: (): Promise<void> => ipcRenderer.invoke('app:clear-view-cache'),
    setTouchBarPage: (page: TouchBarPage): void => ipcRenderer.send('app:touchbar-page', page),
    updateTouchBarState: (state: TouchBarState): void =>
      ipcRenderer.send('app:touchbar-state', state),
    onMenuAction: (callback: (action: AppMenuAction) => void): (() => void) => {
      menuActionSubscribers.add(callback)
      pendingMenuActions.splice(0).forEach(callback)
      return () => menuActionSubscribers.delete(callback)
    },
    onSearchRequest: (callback: (request: MainWindowSearchRequest) => void): (() => void) => {
      searchRequestSubscribers.add(callback)
      if (pendingSearchRequest) {
        const request = pendingSearchRequest
        pendingSearchRequest = undefined
        callback(request)
      }
      return () => searchRequestSubscribers.delete(callback)
    },
    onFocusSearch: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('app:focus-search', listener)
      return () => ipcRenderer.removeListener('app:focus-search', listener)
    },
    onMainWindowFocusChanged: (callback: (isFocused: boolean) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, isFocused: boolean): void =>
        callback(isFocused)
      ipcRenderer.on('app:main-window-focus-changed', listener)
      return () => ipcRenderer.removeListener('app:main-window-focus-changed', listener)
    },
    onShowFindBar: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('app:show-find-bar', listener)
      return () => ipcRenderer.removeListener('app:show-find-bar', listener)
    },
    onTouchBarToggleStar: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('app:touchbar-toggle-star', listener)
      return () => ipcRenderer.removeListener('app:touchbar-toggle-star', listener)
    },
    onTouchBarSelectDictionary: (callback: (dictionaryId: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, dictionaryId: string): void =>
        callback(dictionaryId)
      ipcRenderer.on('app:touchbar-select-dictionary', listener)
      return () => ipcRenderer.removeListener('app:touchbar-select-dictionary', listener)
    }
  }),
  keyboard: Object.freeze({
    getStatus: (): Promise<{ shortcut: string; registered: boolean } | null> =>
      ipcRenderer.invoke('keyboard:status'),
    beginShortcutCapture: (token: string, command: string): Promise<boolean> =>
      ipcRenderer.invoke('keyboard:begin-shortcut-capture', token, command),
    endShortcutCapture: (token: string): Promise<boolean> =>
      ipcRenderer.invoke('keyboard:end-shortcut-capture', token),
    setMainWindowShortcut: (
      shortcut: string
    ): Promise<{
      ok: boolean
      status: { shortcut: string; registered: boolean }
      error?: string
    } | null> => ipcRenderer.invoke('keyboard:set-main-window-shortcut', shortcut)
  }),
  notifications: Object.freeze({
    onToast: (callback: (payload: ToastPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: ToastPayload): void =>
        callback(payload)
      ipcRenderer.on('notification:toast', listener)
      return () => ipcRenderer.removeListener('notification:toast', listener)
    }
  }),
  ocr: Object.freeze({
    getConfig: (): Promise<OcrConfig | null> => ipcRenderer.invoke('ocr:get-config'),
    saveConfig: (config: OcrConfig): Promise<OcrConfig | null> =>
      ipcRenderer.invoke('ocr:save-config', config),
    getSilentOcrStatus: (): Promise<SilentOcrStatus | null> =>
      ipcRenderer.invoke('silent-ocr:status'),
    setSilentOcrShortcut: (shortcut: string): Promise<SilentOcrSettingResult | null> =>
      ipcRenderer.invoke('silent-ocr:set-shortcut', shortcut)
  }),
  tts: Object.freeze({
    ...createTtsPlayback(),
    getConfig: (): Promise<TtsConfig | null> => ipcRenderer.invoke('tts:get-config'),
    saveConfig: (config: TtsConfig): Promise<TtsConfig | null> =>
      ipcRenderer.invoke('tts:save-config', config),
    saveSettings: (request: TtsSaveSettingsRequest): Promise<TtsConfig | null> =>
      ipcRenderer.invoke('tts:save-settings', request),
    getCredentialsStatus: (): Promise<TtsCredentialsStatus | null> =>
      ipcRenderer.invoke('tts:get-credentials-status'),
    getVoices: getSystemTtsVoices,
    onVoicesChanged: onSystemTtsVoicesChanged
  }),
  aiLookup: Object.freeze({
    getConfig: (): Promise<AiLookupPublicConfig | null> =>
      ipcRenderer.invoke('ai-lookup:get-config'),
    saveConfig: (request: AiSaveConfigRequest): Promise<AiLookupPublicConfig | null> =>
      ipcRenderer.invoke('ai-lookup:save-config', request),
    listModels: (request: AiListModelsRequest): Promise<string[]> =>
      ipcRenderer.invoke('ai-lookup:list-models', request),
    testConfig: (request?: AiSaveConfigRequest): Promise<void> =>
      ipcRenderer.invoke('ai-lookup:test-config', request),
    startChat: (request: AiChatRequest): Promise<string | null> =>
      ipcRenderer.invoke('ai-lookup:start-chat', request),
    cancel: (requestId: string): void => ipcRenderer.send('ai-lookup:cancel', requestId),
    onEvent: (callback: (event: AiStreamEventPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: AiStreamEventPayload): void =>
        callback(payload)
      ipcRenderer.on('ai-lookup:event', listener)
      return () => ipcRenderer.removeListener('ai-lookup:event', listener)
    }
  }),
  translation: Object.freeze({
    getSelectionShortcutStatus: (): Promise<SelectionTranslationShortcutStatus | null> =>
      ipcRenderer.invoke('translation:selection-shortcut-status'),
    setSelectionShortcut: (shortcut: string): Promise<SelectionTranslationShortcutResult | null> =>
      ipcRenderer.invoke('translation:set-selection-shortcut', shortcut),
    getScreenshotStatus: (): Promise<ScreenshotTranslationStatus | null> =>
      ipcRenderer.invoke('screenshot-translation:status'),
    setScreenshotShortcut: (shortcut: string): Promise<ScreenshotTranslationSettingResult | null> =>
      ipcRenderer.invoke('screenshot-translation:set-shortcut', shortcut),
    getClipboardShortcutStatus: (): Promise<ClipboardTranslationStatus | null> =>
      ipcRenderer.invoke('translation:clipboard-shortcut-status'),
    setClipboardShortcut: (shortcut: string): Promise<ClipboardTranslationSettingResult | null> =>
      ipcRenderer.invoke('translation:set-clipboard-shortcut', shortcut),
    getReplaceShortcutStatus: (): Promise<ReplaceEditableSelectionShortcutStatus | null> =>
      ipcRenderer.invoke('translation:replace-shortcut-status'),
    setReplaceShortcut: (
      shortcut: string
    ): Promise<ReplaceEditableSelectionShortcutResult | null> =>
      ipcRenderer.invoke('translation:set-replace-shortcut', shortcut),
    getConfig: (): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:get-config'),
    resolveTargetLanguage: (text: string): Promise<TranslationLanguage | null> =>
      ipcRenderer.invoke('translation:resolve-target-language', text),
    saveProvider: (
      request: TranslationSaveProviderRequest
    ): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:save-provider', request),
    removeProvider: (id: string): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:remove-provider', id),
    reorderProviders: (order: string[]): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:reorder-providers', order),
    setTargetLanguage: (language: TranslationLanguage): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:set-target-language', language),
    setSecondaryTargetLanguage: (
      language: TranslationLanguage
    ): Promise<TranslationPublicConfig | null> =>
      ipcRenderer.invoke('translation:set-secondary-target-language', language),
    testProvider: (id: string): Promise<void> =>
      ipcRenderer.invoke('translation:test-provider', id),
    openLanguageSettings: (): Promise<void> =>
      ipcRenderer.invoke('translation:open-language-settings'),
    listModels: (input: { id: string; baseUrl: string; apiKey?: string }): Promise<string[]> =>
      ipcRenderer.invoke('translation:list-models', input),
    testDraft: (input: TranslationSaveProviderRequest): Promise<void> =>
      ipcRenderer.invoke('translation:test-draft', input),
    start: (request: TranslationRequest): Promise<string | null> =>
      ipcRenderer.invoke('translation:start', request),
    cancel: (requestId: string): void => ipcRenderer.send('translation:cancel', requestId),
    onEvent: (callback: (event: TranslationEvent) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: TranslationEvent): void =>
        callback(payload)
      ipcRenderer.on('translation:event', listener)
      return () => ipcRenderer.removeListener('translation:event', listener)
    }
  }),
  searchPopover: Object.freeze({
    show: (): void => ipcRenderer.send('search-popover:show'),
    hide: (): void => ipcRenderer.send('search-popover:hide'),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }): void =>
      ipcRenderer.send('search-popover:set-bounds', bounds),
    update: (
      query: string,
      items: SearchPopoverItem[],
      selectedIndex: number,
      status?: 'loading' | 'empty' | 'error',
      error?: string,
      scopes?: Array<{ id: string | null; name: string; dictionaryCount: number | null }>,
      scopeId?: string | null
    ): void =>
      ipcRenderer.send('search-popover:update', {
        query,
        items,
        selectedIndex,
        status,
        error,
        scopes: scopes ?? [{ id: null, name: '全部', dictionaryCount: null }],
        scopeId: scopeId ?? null
      }),
    onSelect: (callback: (word: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, word: string): void => callback(word)
      ipcRenderer.on('search-popover:selected', listener)
      return () => ipcRenderer.removeListener('search-popover:selected', listener)
    },
    onQueryChange: (callback: (query: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, query: string): void => callback(query)
      ipcRenderer.on('search-popover:query-changed', listener)
      return () => ipcRenderer.removeListener('search-popover:query-changed', listener)
    },
    onSubmit: (callback: (query: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, query: string): void => callback(query)
      ipcRenderer.on('search-popover:submitted', listener)
      return () => ipcRenderer.removeListener('search-popover:submitted', listener)
    },
    onDismiss: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('search-popover:dismissed', listener)
      return () => ipcRenderer.removeListener('search-popover:dismissed', listener)
    },
    onShown: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('search-popover:shown', listener)
      return () => ipcRenderer.removeListener('search-popover:shown', listener)
    },
    onHidden: (callback: () => void): (() => void) => {
      const listener = (): void => callback()
      ipcRenderer.on('search-popover:hidden', listener)
      return () => ipcRenderer.removeListener('search-popover:hidden', listener)
    },
    onScopeMenuOpen: (callback: (open: boolean) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, open: boolean): void => callback(open)
      ipcRenderer.on('search-popover:scope-menu-opened', listener)
      return () => ipcRenderer.removeListener('search-popover:scope-menu-opened', listener)
    }
  }),
  wordCapture: Object.freeze({
    getStatus: (): Promise<WordCaptureStatus | null> => ipcRenderer.invoke('word-capture:status'),
    requestAccess: (): Promise<WordCaptureStatus | null> =>
      ipcRenderer.invoke('word-capture:request-access'),
    openInputMonitoringSettings: (): Promise<OpenInputMonitoringSettingsResult | null> =>
      ipcRenderer.invoke('word-capture:open-input-monitoring-settings'),
    openScreenCaptureSettings: (): Promise<OpenInputMonitoringSettingsResult | null> =>
      ipcRenderer.invoke('word-capture:open-screen-capture-settings'),
    setShortcut: (shortcut: string): Promise<WordCaptureShortcutResult | null> =>
      ipcRenderer.invoke('word-capture:set-shortcut', shortcut),
    setSelectionEnabled: (enabled: boolean): Promise<WordCaptureShortcutResult | null> =>
      ipcRenderer.invoke('word-capture:set-selection-enabled', enabled),
    setOcrShortcut: (
      mode: 'dictionary' | 'ai',
      shortcut: string
    ): Promise<WordCaptureShortcutResult | null> =>
      ipcRenderer.invoke('word-capture:set-ocr-shortcut', mode, shortcut),
    setSelectionDictionaryGroup: (
      groupId: string | null
    ): Promise<WordCaptureShortcutResult | null> =>
      ipcRenderer.invoke('word-capture:set-selection-dictionary-group', groupId),
    removeExcludedProgram: (programName: string): Promise<WordCaptureShortcutResult | null> =>
      ipcRenderer.invoke('word-capture:remove-excluded-program', programName),
    onEvent: (callback: (event: WordCaptureEvent) => void): (() => void) => {
      wordCaptureSubscribers.add(callback)
      if (pendingWordCaptureEvent) {
        const captureEvent = pendingWordCaptureEvent
        pendingWordCaptureEvent = undefined
        callback(captureEvent)
      }
      return () => wordCaptureSubscribers.delete(callback)
    }
  }),
  dictionaryView: Object.freeze({
    show: (target: { dictionaryId: string; term: string; anchor?: string }): Promise<void> =>
      ipcRenderer.invoke('dictionary-view:show', target),
    showAggregate: (target: DictionaryAggregateRequest): Promise<void> =>
      ipcRenderer.invoke('dictionary-view:show-aggregate', target),
    scrollToDictionary: (dictionaryId: string): void =>
      ipcRenderer.send('dictionary-view:scroll-to-dictionary', dictionaryId),
    hide: (): void => ipcRenderer.send('dictionary-view:hide'),
    showFindBar: (): void => ipcRenderer.send('dictionary-view:show-find-bar'),
    setBounds: (bounds: { x: number; y: number; width: number; height: number }): void =>
      ipcRenderer.send('dictionary-view:set-bounds', bounds),
    onLoadingChanged: (callback: (isLoading: boolean) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, isLoading: boolean): void =>
        callback(isLoading)
      ipcRenderer.on('dictionary-view:loading-changed', listener)
      return () => ipcRenderer.removeListener('dictionary-view:loading-changed', listener)
    },
    onActiveDictionaryChanged: (callback: (dictionaryId: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, dictionaryId: number): void =>
        callback(String(dictionaryId))
      ipcRenderer.on('dictionary-view:active-dictionary-changed', listener)
      return () => ipcRenderer.removeListener('dictionary-view:active-dictionary-changed', listener)
    },
    onSwitchDictionary: (
      callback: (request: { direction: 'left' | 'right'; dictionaryId: string }) => void
    ): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        request: { direction: 'left' | 'right'; dictionaryId: string }
      ): void => callback(request)
      ipcRenderer.on('dictionary-view:switch-dictionary', listener)
      return () => ipcRenderer.removeListener('dictionary-view:switch-dictionary', listener)
    },
    onLookupWord: (callback: (request: DictionaryLookupRequest) => void): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        request: DictionaryLookupRequest
      ): void => callback(request)
      ipcRenderer.on('dictionary-view:lookup-word', listener)
      return () => ipcRenderer.removeListener('dictionary-view:lookup-word', listener)
    },
    onExplainWithAi: (callback: (text: string) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, text: string): void => callback(text)
      ipcRenderer.on('dictionary-view:explain-with-ai', listener)
      return () => ipcRenderer.removeListener('dictionary-view:explain-with-ai', listener)
    }
  }),
  embedBrowser: Object.freeze({
    load: (tabId: string, url: string, navigationVersion: number): Promise<void> =>
      ipcRenderer.invoke('embed-browser:load', { tabId, url, navigationVersion }),
    navigateHistory: (request: EmbedBrowserHistoryNavigationRequest): void =>
      ipcRenderer.send('embed-browser:navigate-history', request),
    activate: (
      tabId: string | null,
      bounds?: { x: number; y: number; width: number; height: number }
    ): void => ipcRenderer.send('embed-browser:activate', { tabId, bounds }),
    setBounds: (
      tabId: string,
      bounds: { x: number; y: number; width: number; height: number }
    ): void => ipcRenderer.send('embed-browser:set-bounds', { tabId, bounds }),
    close: (tabId: string): Promise<boolean> => ipcRenderer.invoke('embed-browser:close', tabId),
    onNavigationChanged: (
      callback: (
        tabId: string,
        navigation: { url: string; canGoBack: boolean; canGoForward: boolean }
      ) => void
    ): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        tabId: string,
        navigation: { url: string; canGoBack: boolean; canGoForward: boolean }
      ): void => callback(tabId, navigation)
      ipcRenderer.on('embed-browser:navigation-changed', listener)
      return () => ipcRenderer.removeListener('embed-browser:navigation-changed', listener)
    },
    onLoadingChanged: (callback: (tabId: string, isLoading: boolean) => void): (() => void) => {
      const listener = (
        _event: Electron.IpcRendererEvent,
        tabId: string,
        isLoading: boolean
      ): void => callback(tabId, isLoading)
      ipcRenderer.on('embed-browser:loading-changed', listener)
      return () => ipcRenderer.removeListener('embed-browser:loading-changed', listener)
    }
  }),
  webServer: Object.freeze({
    getStatus: (): Promise<WebServerStatus | null> => ipcRenderer.invoke('web-server:get-status'),
    saveConfig: (config: WebServerConfig): Promise<WebServerStatus | null> =>
      ipcRenderer.invoke('web-server:save-config', config),
    start: (): Promise<WebServerStatus | null> => ipcRenderer.invoke('web-server:start'),
    stop: (): Promise<WebServerStatus | null> => ipcRenderer.invoke('web-server:stop'),
    restart: (): Promise<WebServerStatus | null> => ipcRenderer.invoke('web-server:restart'),
    openUrl: (url: string): Promise<void> => ipcRenderer.invoke('web-server:open-url', url),
    onStatusChanged: (callback: (status: WebServerStatus) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: WebServerStatus): void =>
        callback(status)
      ipcRenderer.on('web-server:status-changed', listener)
      return () => ipcRenderer.removeListener('web-server:status-changed', listener)
    }
  })
})

// Use `contextBridge` APIs to expose Electron APIs to
// renderer only if context isolation is enabled, otherwise
// just add to the DOM global.
try {
  contextBridge.exposeInMainWorld('dictol', api)
} catch (error) {
  console.error(error)
}
