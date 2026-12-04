import { app } from 'electron'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { DictionaryLayout } from '../shared/dictionary-layout'
import type { DictionaryDisplay } from '../shared/dictionary-display'
import type { ThemeMode } from '../shared/theme-mode'
import type { TtsConfig } from '../shared/tts'
import {
  isOcrRecognitionMode,
  type MacOcrConfig,
  type OcrConfig,
  type WindowsOcrConfig
} from '../shared/ocr-settings'
import type { AiLookupConfig } from '../shared/ai-ipc'
import { isAiProviderId } from '../shared/ai-settings'
import {
  SYSTEM_TRANSLATION_PROVIDER_ID,
  TRANSLATION_LANGUAGES,
  type TranslationConfig,
  type TranslationProviderConfig,
  type TranslationProviderKind
} from '../shared/translation'
import { defaultSecondaryTargetLanguage } from '../shared/translation-language'
import {
  DEFAULT_WEB_SERVER_CONFIG,
  isValidWebServerPort,
  MAX_WEB_SERVER_AUTH_TOKEN_LENGTH,
  type WebServerConfig
} from '../shared/web-server'

export type AppConfig = {
  themeMode: ThemeMode
  aggregateLayout: 'vertical' | 'horizontal'
  dictionaryLayout: DictionaryLayout
  dictionaryDisplay: DictionaryDisplay
  featureFlags: {
    lookupWordOnSelection: boolean
  }
  shortcuts: {
    lookupWordOnShortcut: string
    translateSelection: string
    showMainWindow: string
    ocrDictionary: string
    ocrAi: string
    screenshotTranslation: string
    silentOcr: string
    clipboardTranslation: string
    replaceEditableSelection: string
  }
  selection: {
    dictionaryGroupId: number | undefined
    excludedPrograms: string[]
  }
  aiLookup: AiLookupConfig
  tts: TtsConfig
  ocr: OcrConfig
  translation: TranslationConfig
  webServer: WebServerConfig
}

const DEFAULT_MAC_OCR_CONFIG: MacOcrConfig = { engine: 'system', recognitionMode: 'accurate' }
const DEFAULT_WINDOWS_OCR_CONFIG: WindowsOcrConfig = {
  engine: 'system',
  language: 'system',
  captureEngine: 'gdi'
}

const DEFAULT_CONFIG: AppConfig = {
  ocr: process.platform === 'darwin' ? DEFAULT_MAC_OCR_CONFIG : DEFAULT_WINDOWS_OCR_CONFIG,
  themeMode: 'auto',
  aggregateLayout: 'vertical',
  dictionaryLayout: 'single',
  dictionaryDisplay: 'icon',
  featureFlags: {
    lookupWordOnSelection: false
  },
  shortcuts: {
    lookupWordOnShortcut: 'Alt+D',
    translateSelection: 'Alt+Shift+T',
    showMainWindow: 'CommandOrControl+Alt+D',
    ocrDictionary: 'Alt+S',
    ocrAi: 'Alt+T',
    screenshotTranslation: process.platform === 'darwin' ? 'Alt+R' : '',
    silentOcr: '',
    clipboardTranslation: '',
    replaceEditableSelection: ''
  },
  selection: {
    dictionaryGroupId: undefined,
    excludedPrograms: []
  },
  aiLookup: {
    enabled: false,
    provider: 'openai-compatible',
    providerId: 'custom',
    baseUrl: '',
    model: '',
    extraParams: ''
  },
  tts: {
    engine: 'system',
    systemVoiceUri: null,
    openai: { baseUrl: '', model: '', voice: '' },
    elevenlabs: { model: 'eleven_multilingual_v2', voiceId: 'EXAVITQu4vr4xnSDxMaL' },
    azure: { region: '', voice: 'en-US-AndrewNeural' },
    fish: { model: 's2.1-pro-free', voiceId: '' }
  },
  translation: {
    targetLanguage: 'zh',
    secondaryTargetLanguage: 'en',
    providers:
      process.platform === 'darwin'
        ? [
            {
              id: SYSTEM_TRANSLATION_PROVIDER_ID,
              kind: 'system',
              name: '系统翻译',
              enabled: true,
              options: {}
            }
          ]
        : []
  },
  webServer: { ...DEFAULT_WEB_SERVER_CONFIG }
}

export class AppConfigStore {
  constructor(private readonly configPath = join(app.getPath('userData'), 'config.json')) {}

  load(): AppConfig {
    try {
      const value = JSON.parse(readFileSync(this.configPath, 'utf8')) as unknown
      return parseConfig(value)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        this.save(DEFAULT_CONFIG)
      } else {
        console.warn('Failed to load app config; using defaults', error)
      }
      return cloneConfig(DEFAULT_CONFIG)
    }
  }

  save(config: AppConfig): void {
    const normalized = parseConfig(config)
    const temporaryPath = `${this.configPath}.tmp`
    mkdirSync(dirname(this.configPath), { recursive: true })
    writeFileSync(temporaryPath, `${JSON.stringify(normalized, null, 2)}\n`, 'utf8')
    renameSync(temporaryPath, this.configPath)
  }

  addExcludedProgram(programName: string): AppConfig {
    const normalizedProgram = normalizeProgramName(programName)
    if (!normalizedProgram) throw new Error('无效的程序名称')

    const config = this.load()
    if (
      config.selection.excludedPrograms.some(
        (program) => program.toLocaleLowerCase() === normalizedProgram.toLocaleLowerCase()
      )
    ) {
      return config
    }

    const nextConfig: AppConfig = {
      ...cloneConfig(config),
      selection: {
        dictionaryGroupId: config.selection.dictionaryGroupId,
        excludedPrograms: [...config.selection.excludedPrograms, normalizedProgram]
      }
    }
    this.save(nextConfig)
    return nextConfig
  }

  removeExcludedProgram(programName: string): AppConfig {
    const normalizedProgram = normalizeProgramName(programName)
    if (!normalizedProgram) throw new Error('无效的程序名称')

    const config = this.load()
    const excludedPrograms = config.selection.excludedPrograms.filter(
      (program) => program.toLocaleLowerCase() !== normalizedProgram.toLocaleLowerCase()
    )
    const nextConfig: AppConfig = {
      ...cloneConfig(config),
      selection: { dictionaryGroupId: config.selection.dictionaryGroupId, excludedPrograms }
    }
    this.save(nextConfig)
    return nextConfig
  }
}

function parseConfig(value: unknown): AppConfig {
  if (typeof value !== 'object' || value === null) return cloneConfig(DEFAULT_CONFIG)
  const candidate = value as {
    themeMode?: unknown
    aggregateLayout?: unknown
    dictionaryLayout?: unknown
    dictionaryDisplay?: unknown
    featureFlags?: {
      lookupWordOnSelection?: unknown
    }
    shortcuts?: {
      lookupWordOnShortcut?: unknown
      translateSelection?: unknown
      showMainWindow?: unknown
      ocrDictionary?: unknown
      ocrAi?: unknown
      screenshotTranslation?: unknown
      silentOcr?: unknown
      clipboardTranslation?: unknown
      replaceEditableSelection?: unknown
    }
    selection?: { dictionaryGroupId?: unknown; excludedPrograms?: unknown }
    aiLookup?: {
      enabled?: unknown
      provider?: unknown
      providerId?: unknown
      baseUrl?: unknown
      model?: unknown
      extraParams?: unknown
    }
    tts?: {
      engine?: unknown
      systemVoiceUri?: unknown
      openai?: { baseUrl?: unknown; model?: unknown; voice?: unknown }
      elevenlabs?: { model?: unknown; voiceId?: unknown }
      azure?: { region?: unknown; voice?: unknown }
      fish?: { model?: unknown; voiceId?: unknown }
    }
    translation?: {
      targetLanguage?: unknown
      secondaryTargetLanguage?: unknown
      providers?: unknown
    }
    ocr?: Partial<MacOcrConfig & WindowsOcrConfig>
    webServer?: {
      port?: unknown
      allowLan?: unknown
      dictionaryGroupId?: unknown
      authEnabled?: unknown
      authToken?: unknown
    }
  }

  const { recognitionMode, ...windowsOcr } = candidate.ocr ?? {}
  return {
    ocr:
      process.platform === 'darwin'
        ? {
            ...DEFAULT_MAC_OCR_CONFIG,
            recognitionMode: isOcrRecognitionMode(recognitionMode)
              ? recognitionMode
              : DEFAULT_MAC_OCR_CONFIG.recognitionMode
          }
        : process.platform === 'win32'
          ? { ...DEFAULT_WINDOWS_OCR_CONFIG, ...windowsOcr }
          : { ...DEFAULT_WINDOWS_OCR_CONFIG },
    themeMode:
      candidate.themeMode === 'light' || candidate.themeMode === 'dark'
        ? candidate.themeMode
        : DEFAULT_CONFIG.themeMode,
    aggregateLayout: candidate.aggregateLayout === 'horizontal' ? 'horizontal' : 'vertical',
    dictionaryLayout:
      candidate.dictionaryLayout === 'aggregate' ? 'aggregate' : DEFAULT_CONFIG.dictionaryLayout,
    dictionaryDisplay:
      candidate.dictionaryDisplay === 'name' || candidate.dictionaryDisplay === 'icon-and-name'
        ? candidate.dictionaryDisplay
        : DEFAULT_CONFIG.dictionaryDisplay,
    featureFlags: {
      lookupWordOnSelection:
        typeof candidate.featureFlags?.lookupWordOnSelection === 'boolean'
          ? candidate.featureFlags.lookupWordOnSelection
          : DEFAULT_CONFIG.featureFlags.lookupWordOnSelection
    },
    shortcuts: {
      lookupWordOnShortcut:
        typeof candidate.shortcuts?.lookupWordOnShortcut === 'string'
          ? candidate.shortcuts.lookupWordOnShortcut.trim()
          : DEFAULT_CONFIG.shortcuts.lookupWordOnShortcut,
      translateSelection:
        typeof candidate.shortcuts?.translateSelection === 'string'
          ? candidate.shortcuts.translateSelection.trim()
          : DEFAULT_CONFIG.shortcuts.translateSelection,
      showMainWindow:
        typeof candidate.shortcuts?.showMainWindow === 'string'
          ? candidate.shortcuts.showMainWindow.trim()
          : DEFAULT_CONFIG.shortcuts.showMainWindow,
      ocrDictionary:
        typeof candidate.shortcuts?.ocrDictionary === 'string'
          ? candidate.shortcuts.ocrDictionary.trim()
          : DEFAULT_CONFIG.shortcuts.ocrDictionary,
      ocrAi:
        typeof candidate.shortcuts?.ocrAi === 'string'
          ? candidate.shortcuts.ocrAi.trim()
          : DEFAULT_CONFIG.shortcuts.ocrAi,
      screenshotTranslation:
        typeof candidate.shortcuts?.screenshotTranslation === 'string'
          ? candidate.shortcuts.screenshotTranslation.trim()
          : DEFAULT_CONFIG.shortcuts.screenshotTranslation,
      silentOcr:
        typeof candidate.shortcuts?.silentOcr === 'string'
          ? candidate.shortcuts.silentOcr.trim()
          : DEFAULT_CONFIG.shortcuts.silentOcr,
      clipboardTranslation:
        typeof candidate.shortcuts?.clipboardTranslation === 'string'
          ? candidate.shortcuts.clipboardTranslation.trim()
          : DEFAULT_CONFIG.shortcuts.clipboardTranslation,
      replaceEditableSelection:
        typeof candidate.shortcuts?.replaceEditableSelection === 'string'
          ? candidate.shortcuts.replaceEditableSelection.trim()
          : DEFAULT_CONFIG.shortcuts.replaceEditableSelection
    },
    selection: {
      dictionaryGroupId: normalizeDictionaryGroupId(candidate.selection?.dictionaryGroupId),
      excludedPrograms: normalizeExcludedPrograms(candidate.selection?.excludedPrograms)
    },
    aiLookup: {
      enabled:
        typeof candidate.aiLookup?.enabled === 'boolean'
          ? candidate.aiLookup.enabled
          : DEFAULT_CONFIG.aiLookup.enabled,
      provider: 'openai-compatible',
      providerId: isAiProviderId(candidate.aiLookup?.providerId)
        ? candidate.aiLookup.providerId
        : 'custom',
      baseUrl: normalizeConfigString(candidate.aiLookup?.baseUrl, DEFAULT_CONFIG.aiLookup.baseUrl),
      model: normalizeConfigString(candidate.aiLookup?.model, DEFAULT_CONFIG.aiLookup.model),
      extraParams:
        typeof candidate.aiLookup?.extraParams === 'string' ? candidate.aiLookup.extraParams : ''
    },
    tts: {
      engine:
        typeof candidate.tts?.engine === 'string' &&
        ['openai-compatible', 'elevenlabs', 'azure-speech', 'fish-audio'].includes(
          candidate.tts.engine
        )
          ? (candidate.tts.engine as TtsConfig['engine'])
          : 'system',
      systemVoiceUri:
        typeof candidate.tts?.systemVoiceUri === 'string' ? candidate.tts.systemVoiceUri : null,
      openai: {
        baseUrl: normalizeConfigString(candidate.tts?.openai?.baseUrl, ''),
        model: normalizeConfigString(candidate.tts?.openai?.model, ''),
        voice: normalizeConfigString(candidate.tts?.openai?.voice, '')
      },
      elevenlabs: {
        model: normalizeConfigString(
          candidate.tts?.elevenlabs?.model,
          DEFAULT_CONFIG.tts.elevenlabs.model
        ),
        voiceId: normalizeConfigString(
          candidate.tts?.elevenlabs?.voiceId,
          DEFAULT_CONFIG.tts.elevenlabs.voiceId
        )
      },
      azure: {
        region: normalizeConfigString(candidate.tts?.azure?.region, ''),
        voice: normalizeConfigString(candidate.tts?.azure?.voice, DEFAULT_CONFIG.tts.azure.voice)
      },
      fish: {
        model: normalizeConfigString(candidate.tts?.fish?.model, DEFAULT_CONFIG.tts.fish.model),
        voiceId: normalizeConfigString(candidate.tts?.fish?.voiceId, '')
      }
    },
    translation: (() => {
      const targetLanguage = TRANSLATION_LANGUAGES.includes(
        candidate.translation?.targetLanguage as TranslationConfig['targetLanguage']
      )
        ? (candidate.translation?.targetLanguage as TranslationConfig['targetLanguage'])
        : DEFAULT_CONFIG.translation.targetLanguage
      const rawSecondary = TRANSLATION_LANGUAGES.includes(
        candidate.translation
          ?.secondaryTargetLanguage as TranslationConfig['secondaryTargetLanguage']
      )
        ? (candidate.translation
            ?.secondaryTargetLanguage as TranslationConfig['secondaryTargetLanguage'])
        : defaultSecondaryTargetLanguage(targetLanguage)
      const secondaryTargetLanguage =
        rawSecondary === targetLanguage
          ? defaultSecondaryTargetLanguage(targetLanguage)
          : rawSecondary
      return {
        targetLanguage,
        secondaryTargetLanguage,
        providers: normalizeTranslationProviders(candidate.translation?.providers)
      }
    })(),
    webServer: normalizeWebServerConfig(candidate.webServer)
  }
}

function cloneConfig(config: AppConfig): AppConfig {
  return {
    ocr: { ...config.ocr },
    themeMode: config.themeMode,
    aggregateLayout: config.aggregateLayout,
    dictionaryLayout: config.dictionaryLayout,
    dictionaryDisplay: config.dictionaryDisplay,
    featureFlags: { ...config.featureFlags },
    shortcuts: { ...config.shortcuts },
    selection: {
      dictionaryGroupId: config.selection.dictionaryGroupId,
      excludedPrograms: [...config.selection.excludedPrograms]
    },
    aiLookup: {
      ...config.aiLookup
    },
    tts: {
      ...config.tts,
      openai: { ...config.tts.openai },
      elevenlabs: { ...config.tts.elevenlabs },
      azure: { ...config.tts.azure },
      fish: { ...config.tts.fish }
    },
    translation: {
      targetLanguage: config.translation.targetLanguage,
      secondaryTargetLanguage: config.translation.secondaryTargetLanguage,
      providers: config.translation.providers.map((provider) => ({
        ...provider,
        options: { ...provider.options }
      }))
    },
    webServer: { ...config.webServer }
  }
}

function normalizeWebServerConfig(
  value:
    | {
        port?: unknown
        allowLan?: unknown
        dictionaryGroupId?: unknown
        authEnabled?: unknown
        authToken?: unknown
      }
    | undefined
): WebServerConfig {
  const authToken =
    typeof value?.authToken === 'string'
      ? value.authToken.trim().slice(0, MAX_WEB_SERVER_AUTH_TOKEN_LENGTH)
      : DEFAULT_WEB_SERVER_CONFIG.authToken
  const authEnabled =
    typeof value?.authEnabled === 'boolean' && value.authEnabled && Boolean(authToken)
  return {
    port: isValidWebServerPort(value?.port) ? value.port : DEFAULT_WEB_SERVER_CONFIG.port,
    allowLan:
      typeof value?.allowLan === 'boolean' ? value.allowLan : DEFAULT_WEB_SERVER_CONFIG.allowLan,
    dictionaryGroupId: normalizeDictionaryGroupId(value?.dictionaryGroupId),
    authEnabled,
    authToken
  }
}

function normalizeTranslationProviders(value: unknown): TranslationProviderConfig[] {
  if (!Array.isArray(value)) return cloneConfig(DEFAULT_CONFIG).translation.providers
  const providers: TranslationProviderConfig[] = []
  const seen = new Set<string>()
  const kinds: TranslationProviderKind[] = [
    'system',
    'google',
    'microsoft',
    'volcano',
    'baidu',
    'deepl',
    'openai-compatible',
    'youdao-web',
    'google-web',
    'bing-web'
  ]
  for (const item of value) {
    if (!item || typeof item !== 'object') continue
    const provider = item as Record<string, unknown>
    if (typeof provider.id !== 'string' || !provider.id || provider.id.length > 100) continue
    if (!kinds.includes(provider.kind as TranslationProviderKind)) continue
    if (provider.kind === 'system' && provider.id !== SYSTEM_TRANSLATION_PROVIDER_ID) continue
    if (provider.kind !== 'system' && provider.id === SYSTEM_TRANSLATION_PROVIDER_ID) continue
    if (provider.kind === 'system' && process.platform !== 'darwin') continue
    if (seen.has(provider.id)) continue
    seen.add(provider.id)
    const options: Record<string, string> = {}
    const allowedOptions: Record<TranslationProviderKind, string[]> = {
      system: [],
      google: [],
      microsoft: ['region', 'endpoint'],
      volcano: [],
      baidu: ['appId'],
      deepl: ['plan'],
      'openai-compatible': ['baseUrl', 'model', 'providerId', 'extraParams'],
      'youdao-web': [],
      'google-web': [],
      'bing-web': []
    }
    if (provider.options && typeof provider.options === 'object') {
      for (const [key, option] of Object.entries(provider.options)) {
        if (
          allowedOptions[provider.kind as TranslationProviderKind].includes(key) &&
          typeof option === 'string'
        ) {
          options[key] = option.trim()
        }
      }
    }
    const kind = provider.kind as TranslationProviderKind
    const name =
      typeof provider.name === 'string' && provider.name.trim() ? provider.name.trim() : kind
    providers.push({
      id: provider.id,
      kind,
      name: kind === 'system' ? '系统翻译' : name,
      enabled: provider.enabled === true,
      options: provider.kind === 'system' ? {} : options
    })
  }
  if (process.platform === 'darwin' && !seen.has(SYSTEM_TRANSLATION_PROVIDER_ID)) {
    providers.unshift({
      id: SYSTEM_TRANSLATION_PROVIDER_ID,
      kind: 'system',
      name: '系统翻译',
      enabled: true,
      options: {}
    })
  }
  return providers
}

function normalizeConfigString(value: unknown, fallback: string, maxLength?: number): string {
  if (typeof value !== 'string') return fallback
  const normalized = value.trim()
  return normalized && (maxLength === undefined || normalized.length <= maxLength)
    ? normalized
    : fallback
}

function normalizeExcludedPrograms(value: unknown): string[] {
  if (!Array.isArray(value)) return []

  const seen = new Set<string>()
  const programs: string[] = []
  for (const valueItem of value) {
    const program = normalizeProgramName(valueItem)
    if (!program) continue
    const key = program.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    programs.push(program)
  }
  return programs
}

function normalizeDictionaryGroupId(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) return undefined
  return value
}

function normalizeProgramName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const program = value.trim()
  return program ? program : null
}
