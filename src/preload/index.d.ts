import type {
  AiListModelsRequest,
  AiLookupPublicConfig,
  AiSaveConfigRequest
} from '../shared/ai-ipc'
import type { WordCaptureStatus, WordCaptureShortcutResult } from '../main/controller/word-capture'
import type { ToastPayload } from '../shared/notification'
import type { OcrConfig } from '../shared/ocr-settings'
import type { SilentOcrSettingResult, SilentOcrStatus } from '../shared/ocr'
import type {
  TtsConfig,
  TtsCredentialsStatus,
  TtsPlayback,
  TtsSaveSettingsRequest,
  TtsVoice
} from '../shared/tts'
import type { MainWindowSearchRequest } from '../shared/search-request'
import type { AppMenuAction } from '../shared/app-menu'
import type { DictionaryLayout } from '../shared/dictionary-layout'
import type { DictionaryDisplay } from '../shared/dictionary-display'
import type { EmbedBrowserHistoryNavigationRequest } from '../shared/embed-browser'
import type { ThemeMode } from '../shared/theme-mode'
import type {
  CustomCssEditorBounds,
  CustomCssEditorDictionary,
  CustomCssEditorSearchResult,
  CustomCssEditorTheme
} from '../shared/custom-css-editor'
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
import type {
  CreateDictionaryNoteRequest,
  DictionaryNoteCreationResultEvent,
  DictionaryNoteItem,
  DictionaryNoteSearchResult,
  DictionaryNoteWordGroupSearchResult,
  UpdateDictionaryNoteContentRequest
} from '../shared/dictionary-note'
import type { WebServerConfig, WebServerStatus } from '../shared/web-server'

declare global {
  interface Window {
    dictolCustomCssEditor: {
      getDictionary: (dictionaryId: string) => Promise<CustomCssEditorDictionary>
      searchEntry: (dictionaryId: string, term: string) => Promise<CustomCssEditorSearchResult>
      setPreviewBounds: (bounds: CustomCssEditorBounds) => void
      setPreviewTheme: (theme: CustomCssEditorTheme) => void
      openDevTools: () => void
      previewCss: (css: string) => void
      save: (dictionaryId: string, css: string) => Promise<void>
      onEntryWord: (callback: (word: string) => void) => () => void
      onPreviewReady: (callback: (ready: boolean) => void) => () => void
    }
    dictolBrowse: {
      getDictionaryName: (dictionaryId: string) => Promise<string | null>
      listEntryWords: (dictionaryId: string) => Promise<string[]>
      prefixEntryWords: (dictionaryId: string, prefix: string) => Promise<string[]>
      lookup: (dictionaryId: string, term: string) => void
    }
    dictol: {
      platform: NodeJS.Platform
      mainWindowChromeMaterial: 'vibrancy' | 'mica' | null
      selectionExplanation: {
        show: (word: string) => void
      }
      dictionaries: {
        list: () => Promise<
          {
            id: string
            name: string
            description: string | null
            iconUrl: string | null
            customCss: string
            recordCount: string | null
            status: 'pending' | 'importing' | 'ready' | 'error'
            external: boolean
            dictPath: string | null
            enabled: boolean
            createdAt: string
            updatedAt: string
          }[]
        >
        listReady: () => Promise<
          {
            id: string
            name: string
            description: string | null
            recordCount: string | null
            status: 'ready'
            indexStatus: 'building' | 'ready' | 'error' | 'needs_reindex' | 'missing'
            createdAt: string
            updatedAt: string
          }[]
        >
        selectFile: () => Promise<{
          mdxPath: string
          files: {
            sourcePath: string
            relativePath: string
            fileSize: number
            required: boolean
          }[]
          icon: { relativePath: string; previewUrl: string } | null
        } | null>
        selectFolder: () => Promise<{
          rootPath: string
          dictionaries: {
            mdxPath: string
            relativePath: string
            resourceFileCount: number
          }[]
        } | null>
        getInfo: (dictionaryId: string) => Promise<{
          title: string
          description: string
          dictionaryFileNames: string[]
          entryCount: string
          version: string
          engineVersion: number
          requiredVersion: number | null
          format: string
          encoding: string
          encrypted: number
          keyCaseSensitive: boolean
          stripKey: boolean
        }>
        getIndexInfo: (dictionaryId: string) => Promise<{
          dictionaryId: string
          indexPath: string
          status: 'building' | 'ready' | 'error' | 'needs_reindex' | 'missing'
          entryCount: number | null
          termCount: number | null
          fileSize: number | null
          builtAt: string | null
        }>
        openIndexDirectory: (dictionaryId: string) => Promise<void>
        reindex: (dictionaryId: string) => Promise<{
          dictionaryId: string
          indexPath: string
          status: 'building' | 'ready' | 'error' | 'needs_reindex' | 'missing'
          entryCount: number | null
          termCount: number | null
          fileSize: number | null
          builtAt: string | null
        }>
        import: (request: {
          mdxPath: string
          copyFiles: boolean
          selectedRelativePaths: string[]
        }) => Promise<{
          id: string
          name: string
          status: 'importing'
          directory: string
          files: {
            id: string
            name: string
            type: 'mdx' | 'mdd'
          }[]
        }>
        importFolder: (request: {
          rootPath: string
          copyFiles: boolean
          selectedMdxPaths: string[]
        }) => Promise<
          {
            id: string
            name: string
            status: 'importing'
            directory: string
            files: {
              id: string
              name: string
              type: 'mdx' | 'mdd'
            }[]
          }[]
        >
        delete: (dictionaryId: string) => Promise<void>
        openDirectory: (dictionaryId: string) => Promise<void>
        openBrowse: (dictionaryId: string) => Promise<void>
        reorder: (dictionaryIds: string[]) => Promise<void>
        updateName: (dictionaryId: string, name: string) => Promise<void>
        updateEnabled: (dictionaryId: string, enabled: boolean) => Promise<void>
        openCustomCssEditor: (dictionaryId: string) => Promise<void>
        updateCustomCss: (dictionaryId: string, customCss: string) => Promise<void>
        groups: {
          list: () => Promise<
            {
              id: string
              name: string
              sortOrder: number
              dictionaryIds: string[]
            }[]
          >
          create: (name: string) => Promise<{
            id: string
            name: string
            sortOrder: number
            dictionaryIds: string[]
          }>
          updateName: (groupId: string, name: string) => Promise<void>
          delete: (groupId: string) => Promise<void>
          updateMembers: (groupId: string, dictionaryIds: string[]) => Promise<void>
        }
      }
      onlineDictionaries: {
        list: () => Promise<
          {
            id: string
            name: string
            faviconUrl: string
            urlTemplate: string
          }[]
        >
        add: (input: { name: string; faviconUrl: string; urlTemplate: string }) => Promise<{
          id: string
          name: string
          faviconUrl: string
          urlTemplate: string
        }>
        remove: (id: string) => Promise<void>
        reorder: (ids: string[]) => Promise<void>
      }
      entries: {
        search: (
          prefix: string,
          limit?: number,
          groupId?: string | null
        ) => Promise<
          {
            word: string
            normalizedWord: string
            dictionaryIds: string[]
          }[]
        >
        lookup: (
          term: string,
          groupId?: string | null
        ) => Promise<{
          word: string
          normalizedWord: string
          dictionaries: {
            dictionaryId: string
            dictionaryName: string
            dictionaryIconUrl: string | null
          }[]
        } | null>
        listGroups: () => Promise<
          {
            id: string
            name: string
            dictionaryCount: number
          }[]
        >
      }
      dictionarySearchScope: {
        get: () => Promise<string | null>
        set: (
          groupId: string | null,
          source: 'search-panel' | 'search-popover'
        ) => Promise<string | null>
        onChanged: (
          callback: (change: {
            groupId: string | null
            source: 'search-panel' | 'search-popover'
          }) => void
        ) => () => void
      }
      history: {
        list: () => Promise<
          {
            id: string
            term: string
            queryCount: number
            lastQueriedAt: string
          }[]
        >
        record: (term: string) => Promise<void>
        clear: () => Promise<void>
        onChanged: (callback: () => void) => () => void
      }
      wordbooks: {
        list: () => Promise<
          {
            id: string
            name: string
            isDefault: boolean
            wordCount: number
            createdAt: string
            updatedAt: string
          }[]
        >
        create: (name: string) => Promise<{
          id: string
          name: string
          isDefault: boolean
          wordCount: number
          createdAt: string
          updatedAt: string
        }>
        listWords: (
          wordbookId?: string,
          page?: number,
          pageSize?: number,
          tagId?: string | null,
          keyword?: string
        ) => Promise<{
          items: {
            id: string
            wordbookId: string
            wordbookName: string
            word: string
            star: number
            dictionaryWord: string | null
            phonetic: string | null
            definition: string | null
            translation: string | null
            tags: { id: string; name: string }[]
            createdAt: string
            updatedAt: string
          }[]
          total: number
        }>
        addWord: (
          word: string,
          star?: number
        ) => Promise<{
          id: string
          wordbookId: string
          wordbookName: string
          word: string
          star: number
          dictionaryWord: string | null
          phonetic: string | null
          definition: string | null
          translation: string | null
          tags: { id: string; name: string }[]
          createdAt: string
          updatedAt: string
        }>
        importWords: (
          text: string,
          wordbookId?: string
        ) => Promise<{
          imported: number
          matched: number
          unmatched: number
          wordbookId: string
          wordbookName: string
        }>
        toggleStar: (word: string) => Promise<void>
        unStarWord: (word: string) => Promise<void>
        isStarred: (word: string) => Promise<boolean>
        updateStar: (word: string, star: number) => Promise<void>
        moveWords: (wordIds: string[], destinationWordbookId: string) => Promise<void>
        export: (
          request:
            | { scope: 'all' }
            | { scope: 'wordbook'; wordbookId: string }
            | { scope: 'selected'; wordIds: string[] },
          directoryPath: string
        ) => Promise<{ started: boolean }>
        getExportStatus: () => Promise<{
          state: 'idle' | 'exporting' | 'completed' | 'error'
          destinationPath: string | null
          error: string | null
        }>
        onExportStatus: (
          callback: (status: {
            state: 'idle' | 'exporting' | 'completed' | 'error'
            destinationPath: string | null
            error: string | null
          }) => void
        ) => () => void
        selectDirectory: () => Promise<string | null>
        deleteWordbook: (wordbookId: string) => Promise<void>
        renameWordbook: (wordbookId: string, name: string) => Promise<void>
        listTags: () => Promise<{ id: string; name: string; wordCount: number }[]>
        createTag: (name: string) => Promise<{ id: string; name: string }>
        renameTag: (tagId: string, name: string) => Promise<void>
        deleteTag: (tagId: string) => Promise<void>
        setWordTags: (wordId: string, tagIds: string[]) => Promise<void>
        addTagToWords: (wordIds: string[], tagId: string) => Promise<void>
        removeTagFromWords: (wordIds: string[], tagId: string) => Promise<void>
      }
      dictionaryNotes: {
        search: (
          query: string,
          page: number,
          pageSize: number
        ) => Promise<DictionaryNoteSearchResult>
        searchByWord: (
          query: string,
          page: number,
          pageSize: number
        ) => Promise<DictionaryNoteWordGroupSearchResult>
        listByTerm: (term: string) => Promise<DictionaryNoteItem[]>
        countByTerm: (term: string) => Promise<number>
        onCreationResult: (
          callback: (payload: DictionaryNoteCreationResultEvent) => void
        ) => () => void
        create: (input: CreateDictionaryNoteRequest) => Promise<DictionaryNoteItem>
        updateContent: (
          noteId: string,
          content: UpdateDictionaryNoteContentRequest
        ) => Promise<void>
        delete: (noteId: string) => Promise<void>
      }
      app: {
        getVersion: () => Promise<string | null>
        isMainWindowFocused: () => Promise<boolean>
        getAggregateLayout: () => Promise<'vertical' | 'horizontal' | null>
        saveAggregateLayout: (
          layout: 'vertical' | 'horizontal'
        ) => Promise<'vertical' | 'horizontal' | null>
        getDictionaryLayout: () => Promise<DictionaryLayout | null>
        getRunningDictionaryLayout: () => Promise<DictionaryLayout | null>
        saveDictionaryLayout: (layout: DictionaryLayout) => Promise<DictionaryLayout | null>
        getDictionaryDisplay: () => Promise<DictionaryDisplay | null>
        saveDictionaryDisplay: (display: DictionaryDisplay) => Promise<DictionaryDisplay | null>
        getThemeMode: () => Promise<ThemeMode | null>
        saveThemeMode: (themeMode: ThemeMode) => Promise<ThemeMode | null>
        getResourceCacheSize: () => Promise<number>
        clearResourceCache: () => Promise<void>
        openResourceCacheDirectory: () => Promise<void>
        getViewCacheSize: () => Promise<number>
        clearViewCache: () => Promise<void>
        setTouchBarPage: (page: TouchBarPage) => void
        updateTouchBarState: (state: TouchBarState) => void
        onMenuAction: (callback: (action: AppMenuAction) => void) => () => void
        onSearchRequest: (callback: (request: MainWindowSearchRequest) => void) => () => void
        onFocusSearch: (callback: () => void) => () => void
        onMainWindowFocusChanged: (callback: (isFocused: boolean) => void) => () => void
        onShowFindBar: (callback: () => void) => () => void
        onTouchBarToggleStar: (callback: () => void) => () => void
        onTouchBarSelectDictionary: (callback: (dictionaryId: string) => void) => () => void
      }
      keyboard: {
        getStatus: () => Promise<{ shortcut: string; registered: boolean } | null>
        beginShortcutCapture: (token: string, command: string) => Promise<boolean>
        endShortcutCapture: (token: string) => Promise<boolean>
        setMainWindowShortcut: (shortcut: string) => Promise<{
          ok: boolean
          status: { shortcut: string; registered: boolean }
          error?: string
        } | null>
      }
      notifications: {
        onToast: (callback: (payload: ToastPayload) => void) => () => void
      }
      ocr: {
        getConfig: () => Promise<OcrConfig | null>
        saveConfig: (config: OcrConfig) => Promise<OcrConfig | null>
        getSilentOcrStatus: () => Promise<SilentOcrStatus | null>
        setSilentOcrShortcut: (shortcut: string) => Promise<SilentOcrSettingResult | null>
      }
      tts: TtsPlayback & {
        getConfig: () => Promise<TtsConfig | null>
        saveConfig: (config: TtsConfig) => Promise<TtsConfig | null>
        saveSettings: (request: TtsSaveSettingsRequest) => Promise<TtsConfig | null>
        getCredentialsStatus: () => Promise<TtsCredentialsStatus | null>
        getVoices: () => TtsVoice[]
        onVoicesChanged: (callback: () => void) => () => void
      }
      aiLookup: {
        getConfig: () => Promise<AiLookupPublicConfig | null>
        saveConfig: (request: AiSaveConfigRequest) => Promise<AiLookupPublicConfig | null>
        listModels: (request: AiListModelsRequest) => Promise<string[]>
        testConfig: (request?: AiSaveConfigRequest) => Promise<void>
        startChat: (request: {
          messages: Array<{ role: 'user' | 'assistant'; content: string }>
          promptTarget?: 'sidebar'
          lookupContext?: {
            sourceText: string
          }
        }) => Promise<string | null>
        cancel: (requestId: string) => void
        onEvent: (
          callback: (event: {
            requestId: string
            type: 'delta' | 'done' | 'error'
            text?: string
            message?: string
          }) => void
        ) => () => void
      }
      translation: {
        getSelectionShortcutStatus: () => Promise<SelectionTranslationShortcutStatus | null>
        setSelectionShortcut: (
          shortcut: string
        ) => Promise<SelectionTranslationShortcutResult | null>
        getScreenshotStatus: () => Promise<ScreenshotTranslationStatus | null>
        setScreenshotShortcut: (
          shortcut: string
        ) => Promise<ScreenshotTranslationSettingResult | null>
        getClipboardShortcutStatus: () => Promise<ClipboardTranslationStatus | null>
        setClipboardShortcut: (
          shortcut: string
        ) => Promise<ClipboardTranslationSettingResult | null>
        getReplaceShortcutStatus: () => Promise<ReplaceEditableSelectionShortcutStatus | null>
        setReplaceShortcut: (
          shortcut: string
        ) => Promise<ReplaceEditableSelectionShortcutResult | null>
        getConfig: () => Promise<TranslationPublicConfig | null>
        resolveTargetLanguage: (text: string) => Promise<TranslationLanguage | null>
        saveProvider: (
          request: TranslationSaveProviderRequest
        ) => Promise<TranslationPublicConfig | null>
        removeProvider: (id: string) => Promise<TranslationPublicConfig | null>
        reorderProviders: (order: string[]) => Promise<TranslationPublicConfig | null>
        setTargetLanguage: (
          language: TranslationLanguage
        ) => Promise<TranslationPublicConfig | null>
        setSecondaryTargetLanguage: (
          language: TranslationLanguage
        ) => Promise<TranslationPublicConfig | null>
        testProvider: (id: string) => Promise<void>
        openLanguageSettings: () => Promise<void>
        listModels: (input: { id: string; baseUrl: string; apiKey?: string }) => Promise<string[]>
        testDraft: (input: TranslationSaveProviderRequest) => Promise<void>
        start: (request: TranslationRequest) => Promise<string | null>
        cancel: (requestId: string) => void
        onEvent: (callback: (event: TranslationEvent) => void) => () => void
      }
      searchPopover: {
        show: () => void
        hide: () => void
        setBounds: (bounds: { x: number; y: number; width: number; height: number }) => void
        update: (
          query: string,
          items: { word: string; description: string; recent: boolean }[],
          selectedIndex: number,
          status?: 'loading' | 'empty' | 'error',
          error?: string,
          scopes?: Array<{ id: string | null; name: string; dictionaryCount: number | null }>,
          scopeId?: string | null
        ) => void
        onSelect: (callback: (word: string) => void) => () => void
        onQueryChange: (callback: (query: string) => void) => () => void
        onSubmit: (callback: (query: string) => void) => () => void
        onDismiss: (callback: () => void) => () => void
        onShown: (callback: () => void) => () => void
        onHidden: (callback: () => void) => () => void
        onScopeMenuOpen: (callback: (open: boolean) => void) => () => void
      }
      wordCapture: {
        getStatus: () => Promise<WordCaptureStatus | null>
        requestAccess: () => Promise<WordCaptureStatus | null>
        openInputMonitoringSettings: () => Promise<{ ok: boolean; error?: string } | null>
        openScreenCaptureSettings: () => Promise<{ ok: boolean; error?: string } | null>
        setShortcut: (shortcut: string) => Promise<WordCaptureShortcutResult | null>
        setSelectionEnabled: (enabled: boolean) => Promise<WordCaptureShortcutResult | null>
        setSelectionDictionaryGroup: (
          groupId: string | null
        ) => Promise<WordCaptureShortcutResult | null>
        removeExcludedProgram: (programName: string) => Promise<WordCaptureShortcutResult | null>
        setOcrShortcut: (
          mode: 'dictionary' | 'ai',
          shortcut: string
        ) => Promise<WordCaptureShortcutResult | null>
        onEvent: (
          callback: (
            event:
              | { type: 'permission-required' }
              | { type: 'empty' }
              | { type: 'error'; message: string }
          ) => void
        ) => () => void
      }
      dictionaryView: {
        show: (target: { dictionaryId: string; term: string; anchor?: string }) => Promise<void>
        showAggregate: (target: {
          term: string
          dictionaryId?: string
          anchor?: string
        }) => Promise<void>
        scrollToDictionary: (dictionaryId: string) => void
        hide: () => void
        showFindBar: () => void
        setBounds: (bounds: { x: number; y: number; width: number; height: number }) => void
        onLoadingChanged: (callback: (isLoading: boolean) => void) => () => void
        onActiveDictionaryChanged: (callback: (dictionaryId: string) => void) => () => void
        onSwitchDictionary: (
          callback: (request: { direction: 'left' | 'right'; dictionaryId: string }) => void
        ) => () => void
        onLookupWord: (
          callback: (request: {
            word: string
            sourceDictionaryId?: string
            anchor?: string
          }) => void
        ) => () => void
        onExplainWithAi: (callback: (text: string) => void) => () => void
      }
      embedBrowser: {
        load: (tabId: string, url: string, navigationVersion: number) => Promise<void>
        navigateHistory: (request: EmbedBrowserHistoryNavigationRequest) => void
        activate: (
          tabId: string | null,
          bounds?: { x: number; y: number; width: number; height: number }
        ) => void
        setBounds: (
          tabId: string,
          bounds: { x: number; y: number; width: number; height: number }
        ) => void
        close: (tabId: string) => Promise<boolean>
        onNavigationChanged: (
          callback: (
            tabId: string,
            navigation: { url: string; canGoBack: boolean; canGoForward: boolean }
          ) => void
        ) => () => void
        onLoadingChanged: (callback: (tabId: string, isLoading: boolean) => void) => () => void
      }
      webServer: {
        getStatus: () => Promise<WebServerStatus | null>
        saveConfig: (config: WebServerConfig) => Promise<WebServerStatus | null>
        start: () => Promise<WebServerStatus | null>
        stop: () => Promise<WebServerStatus | null>
        restart: () => Promise<WebServerStatus | null>
        openUrl: (url: string) => Promise<void>
        onStatusChanged: (callback: (status: WebServerStatus) => void) => () => void
      }
    }
  }
}

export {}
