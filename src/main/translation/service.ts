import { randomUUID } from 'node:crypto'
import type { AppConfigStore } from '../app-config'
import {
  SYSTEM_TRANSLATION_PROVIDER_ID,
  TRANSLATION_LANGUAGES,
  TRANSLATION_MAX_TEXT_LENGTH,
  type TranslationEvent,
  type TranslationLanguage,
  type TranslationProviderConfig,
  type TranslationPublicConfig,
  type TranslationRequest,
  type TranslationSaveProviderRequest,
  type TranslationSourceLanguage
} from '../../shared/translation'
import { TranslationCredentialStore } from './credentials'
import { adapters } from './providers'
import { resolveTargetLanguage } from './language'
import { isSystemTranslationAvailable } from './system'
import { isAiProviderId, normalizeAiBaseUrl, parseAiExtraParams } from '../../shared/ai-settings'
import { createOpenAiClient } from '../lib/openai-client'

const REQUEST_TIMEOUT_MS = 120_000
const SYSTEM_REQUEST_TIMEOUT_MS = 600_000

export class TranslationService {
  private readonly credentials = new TranslationCredentialStore()
  private readonly requests = new Map<string, AbortController>()

  constructor(private readonly appConfig: AppConfigStore) {}

  getConfig(): TranslationPublicConfig {
    const config = this.appConfig.load()
    return {
      targetLanguage: config.translation.targetLanguage,
      secondaryTargetLanguage: config.translation.secondaryTargetLanguage,
      providers: config.translation.providers.map((provider) => {
        const credentials = this.credentials.get(provider.id)
        return {
          ...provider,
          options: { ...provider.options },
          hasCredentials: Boolean(
            credentials.apiKey || credentials.accessKeyId || credentials.secretKey
          ),
          available: provider.enabled && this.isReady(provider, credentials)
        }
      })
    }
  }

  saveProvider(input: TranslationSaveProviderRequest): TranslationPublicConfig {
    validateProvider(input)
    const config = this.appConfig.load()
    const providers = [...config.translation.providers]
    const index = providers.findIndex((provider) => provider.id === input.id)
    if (
      index < 0 &&
      input.kind !== 'system' &&
      providers.filter((provider) => provider.kind !== 'system').length >= 20
    ) {
      throw new Error('最多添加 20 个自定义翻译服务。')
    }
    if (index >= 0 && providers[index].kind !== input.kind) {
      throw new Error('不能改变现有服务的类型。')
    }
    if (
      index < 0 &&
      ['youdao-web', 'google-web', 'bing-web'].includes(input.kind) &&
      providers.some((provider) => provider.kind === input.kind)
    ) {
      throw new Error('该网页版翻译服务已添加。')
    }
    const provider: TranslationProviderConfig = {
      id: input.id,
      kind: input.kind,
      name: input.kind === 'system' ? '系统翻译' : input.name.trim(),
      enabled: input.enabled,
      options: input.kind === 'system' ? {} : normalizeOptions(input.kind, input.options)
    }
    const endpointChanged =
      input.kind === 'openai-compatible' &&
      index >= 0 &&
      normalizeAiBaseUrl(providers[index].options.baseUrl ?? '') !==
        normalizeAiBaseUrl(provider.options.baseUrl)
    if (index >= 0) providers[index] = provider
    else providers.push(provider)
    this.appConfig.save({
      ...config,
      translation: { ...config.translation, providers }
    })
    try {
      if (
        input.kind !== 'system' &&
        input.credentials &&
        Object.keys(input.credentials).length > 0
      ) {
        const credentials = Object.fromEntries(
          Object.entries(input.credentials)
            .filter(
              ([key, value]) =>
                ['apiKey', 'accessKeyId', 'secretAccessKey', 'secretKey'].includes(key) &&
                typeof value === 'string' &&
                value.trim().length > 0
            )
            .map(([key, value]) => [key, value.trim()])
        )
        if (Object.keys(credentials).length > 0)
          this.credentials.save(input.id, credentials, endpointChanged)
        else if (endpointChanged) this.credentials.delete(input.id)
      } else if (endpointChanged) {
        this.credentials.delete(input.id)
      }
    } catch (error) {
      this.appConfig.save(config)
      throw error
    }
    return this.getConfig()
  }

  removeProvider(id: string): TranslationPublicConfig {
    if (id === SYSTEM_TRANSLATION_PROVIDER_ID) {
      throw new Error('内置翻译服务不能删除，可以在翻译服务中关闭。')
    }
    const config = this.appConfig.load()
    const providers = config.translation.providers.filter((provider) => provider.id !== id)
    this.appConfig.save({ ...config, translation: { ...config.translation, providers } })
    this.credentials.delete(id)
    return this.getConfig()
  }

  reorderProviders(order: string[]): TranslationPublicConfig {
    const config = this.appConfig.load()
    const current = config.translation.providers
    const providerById = new Map(current.map((provider) => [provider.id, provider]))
    if (
      !Array.isArray(order) ||
      order.length !== current.length ||
      new Set(order).size !== current.length ||
      !order.every((id) => typeof id === 'string' && providerById.has(id))
    ) {
      throw new Error('无效的翻译服务顺序。')
    }
    if (current.every((provider, index) => provider.id === order[index])) return this.getConfig()
    const providers = order.map((id) => providerById.get(id)!)
    this.appConfig.save({ ...config, translation: { ...config.translation, providers } })
    return this.getConfig()
  }

  setTargetLanguage(targetLanguage: TranslationLanguage): TranslationPublicConfig {
    if (!TRANSLATION_LANGUAGES.includes(targetLanguage)) throw new Error('不支持的目标语言。')
    const config = this.appConfig.load()
    const secondaryTargetLanguage =
      targetLanguage === config.translation.secondaryTargetLanguage
        ? config.translation.targetLanguage
        : config.translation.secondaryTargetLanguage
    this.appConfig.save({
      ...config,
      translation: {
        ...config.translation,
        targetLanguage,
        secondaryTargetLanguage
      }
    })
    return this.getConfig()
  }

  setSecondaryTargetLanguage(
    secondaryTargetLanguage: TranslationLanguage
  ): TranslationPublicConfig {
    if (!TRANSLATION_LANGUAGES.includes(secondaryTargetLanguage)) {
      throw new Error('不支持的第二语言。')
    }
    const config = this.appConfig.load()
    const targetLanguage =
      secondaryTargetLanguage === config.translation.targetLanguage
        ? config.translation.secondaryTargetLanguage
        : config.translation.targetLanguage
    this.appConfig.save({
      ...config,
      translation: {
        ...config.translation,
        targetLanguage,
        secondaryTargetLanguage
      }
    })
    return this.getConfig()
  }

  resolveTargetLanguage(text: string): TranslationLanguage {
    const config = this.appConfig.load()
    return resolveTargetLanguage(
      text,
      config.translation.targetLanguage,
      config.translation.secondaryTargetLanguage
    )
  }

  start(request: TranslationRequest, onEvent: (event: TranslationEvent) => void): string {
    validateRequest(request)
    const requestId = randomUUID()
    const controller = new AbortController()
    this.requests.set(requestId, controller)
    queueMicrotask(() => void this.run(requestId, request, controller, onEvent))
    return requestId
  }

  async testProvider(id: string): Promise<void> {
    const config = this.appConfig.load()
    const provider = config.translation.providers.find((item) => item.id === id)
    if (!provider) throw new Error('翻译服务不存在。')
    const credentials = this.credentials.get(provider.id)
    await this.testProviderConfig(provider, credentials, config.translation.targetLanguage)
  }

  async listModels(input: { id: string; baseUrl: string; apiKey?: string }): Promise<string[]> {
    const baseUrl = normalizeAiBaseUrl(input.baseUrl)
    if (!baseUrl) throw new Error('请填写有效的服务地址。')
    const apiKey = this.resolveDraftCredentials(input.id, baseUrl, input.apiKey).apiKey ?? ''
    const page = await createOpenAiClient(baseUrl, apiKey, 30_000).models.list()
    if (!Array.isArray(page.data) || page.data.some((model) => typeof model?.id !== 'string')) {
      throw new Error('模型列表格式无效，仍可手动输入模型名称。')
    }
    return [...new Set(page.data.map((model) => model.id).filter(Boolean))].sort()
  }

  async testDraft(input: TranslationSaveProviderRequest): Promise<void> {
    validateProvider(input)
    if (input.kind !== 'openai-compatible') throw new Error('不支持的翻译服务。')
    const provider = { ...input, options: normalizeOptions(input.kind, input.options) }
    const credentials = this.resolveDraftCredentials(
      input.id,
      provider.options.baseUrl,
      input.credentials?.apiKey
    )
    await this.testProviderConfig(
      provider,
      credentials,
      this.appConfig.load().translation.targetLanguage
    )
  }

  private resolveDraftCredentials(
    id: string,
    baseUrl: string,
    apiKey?: string
  ): Record<string, string> {
    if (apiKey?.trim()) return { apiKey: apiKey.trim() }
    const saved = this.appConfig
      .load()
      .translation.providers.find(
        (provider) => provider.id === id && provider.kind === 'openai-compatible'
      )
    return saved && normalizeAiBaseUrl(saved.options.baseUrl ?? '') === normalizeAiBaseUrl(baseUrl)
      ? this.credentials.get(id)
      : {}
  }

  private async testProviderConfig(
    provider: TranslationProviderConfig,
    credentials: Record<string, string>,
    defaultTarget: TranslationLanguage
  ): Promise<void> {
    if (!this.isReady(provider, credentials)) throw new Error('请先完成服务配置。')
    const targetLanguage = provider.kind === 'system' ? defaultTarget : 'zh'
    const sourceLanguage = targetLanguage === 'en' ? 'zh' : 'en'
    const verificationText = sourceLanguage === 'zh' ? '你好' : 'Hello'
    const controller = new AbortController()
    const timeout = setTimeout(
      () => controller.abort(),
      provider.kind === 'system' ? SYSTEM_REQUEST_TIMEOUT_MS : 15_000
    )
    try {
      await adapters[provider.kind]({
        config: provider,
        credentials,
        request: {
          providerId: provider.id,
          text: provider.kind === 'youdao-web' ? 'This is a test.' : verificationText,
          sourceLanguage,
          targetLanguage
        },
        signal: controller.signal,
        onDelta: () => undefined
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('验证超时，请重试。')
      throw error
    } finally {
      clearTimeout(timeout)
    }
  }

  cancel(requestId: string): void {
    this.requests.get(requestId)?.abort()
    this.requests.delete(requestId)
  }

  /**
   * Used exclusively by "翻译并替换": tries enabled & ready providers in configured order,
   * falling back to subsequent providers on failure until one succeeds or all fail.
   */
  async translateWithFallback(input: {
    text: string
    targetLanguage: TranslationLanguage
    sourceLanguage?: TranslationSourceLanguage
    signal: AbortSignal
  }): Promise<{
    text: string
    providerId: string
    providerName: string
    detectedSourceLanguage?: string
  }> {
    const sourceLanguage = input.sourceLanguage ?? 'auto'
    if (
      typeof input.text !== 'string' ||
      !input.text.trim() ||
      input.text.length > TRANSLATION_MAX_TEXT_LENGTH ||
      !TRANSLATION_LANGUAGES.includes(input.targetLanguage) ||
      (sourceLanguage !== 'auto' && !TRANSLATION_LANGUAGES.includes(sourceLanguage)) ||
      sourceLanguage === input.targetLanguage
    ) {
      throw new Error('翻译文本或语言设置无效。')
    }

    const config = this.appConfig.load()
    const languagePreferences: readonly TranslationLanguage[] = [
      config.translation.targetLanguage,
      config.translation.secondaryTargetLanguage
    ]
    const candidates = config.translation.providers
      .map((provider) => ({
        provider,
        credentials: this.credentials.get(provider.id)
      }))
      .filter(
        ({ provider, credentials }) => provider.enabled && this.isReady(provider, credentials)
      )

    if (candidates.length === 0) {
      throw new Error('请先在翻译设置中启用并配置至少一个翻译服务。')
    }

    let lastErrorMessage = '翻译失败。'
    for (const { provider, credentials } of candidates) {
      input.signal.throwIfAborted()
      const attemptController = new AbortController()
      let timedOut = false
      const onParentAbort = (): void => attemptController.abort()
      input.signal.addEventListener('abort', onParentAbort, { once: true })
      const timeout = setTimeout(
        () => {
          timedOut = true
          attemptController.abort()
        },
        provider.kind === 'system' ? SYSTEM_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
      )
      try {
        const result = await adapters[provider.kind]({
          config: provider,
          credentials,
          request: {
            providerId: provider.id,
            text: input.text,
            sourceLanguage,
            targetLanguage: input.targetLanguage
          },
          signal: attemptController.signal,
          languagePreferences,
          onDelta: () => undefined
        })
        input.signal.throwIfAborted()
        if (!result.text?.trim()) {
          lastErrorMessage = `${provider.name}没有返回有效译文。`
          continue
        }
        return {
          text: result.text,
          providerId: provider.id,
          providerName: provider.name,
          detectedSourceLanguage: result.detectedSourceLanguage
        }
      } catch (error) {
        if (input.signal.aborted) throw error
        lastErrorMessage = timedOut
          ? `${provider.name}翻译超时。`
          : error instanceof Error && error.message
            ? error.message
            : `${provider.name}翻译失败。`
      } finally {
        clearTimeout(timeout)
        input.signal.removeEventListener('abort', onParentAbort)
      }
    }

    throw new Error(lastErrorMessage)
  }

  dispose(): void {
    for (const controller of this.requests.values()) controller.abort()
    this.requests.clear()
  }

  private async run(
    requestId: string,
    request: TranslationRequest,
    controller: AbortController,
    onEvent: (event: TranslationEvent) => void
  ): Promise<void> {
    let timedOut = false
    let timeout: ReturnType<typeof setTimeout> | undefined
    try {
      const appConfig = this.appConfig.load()
      const provider = appConfig.translation.providers.find(
        (item) => item.id === request.providerId
      )
      if (!provider || !provider.enabled) throw new Error('翻译服务未启用。')
      timeout = setTimeout(
        () => {
          timedOut = true
          controller.abort()
        },
        provider.kind === 'system' ? SYSTEM_REQUEST_TIMEOUT_MS : REQUEST_TIMEOUT_MS
      )
      const credentials = this.credentials.get(provider.id)
      if (!this.isReady(provider, credentials)) throw new Error('请先完成翻译服务配置。')
      let streamed = false
      const result = await adapters[provider.kind]({
        config: provider,
        credentials,
        request,
        signal: controller.signal,
        languagePreferences: [
          appConfig.translation.targetLanguage,
          appConfig.translation.secondaryTargetLanguage
        ],
        onDelta: (text) => {
          streamed = true
          if (!controller.signal.aborted) onEvent({ requestId, type: 'delta', text })
        }
      })
      if (controller.signal.aborted) return
      if (!streamed) onEvent({ requestId, type: 'delta', text: result.text })
      onEvent({ requestId, type: 'done', detectedSourceLanguage: result.detectedSourceLanguage })
    } catch (error) {
      if (timedOut) {
        onEvent({ requestId, type: 'error', message: '翻译超时，请重试。' })
      } else if (!controller.signal.aborted) {
        onEvent({
          requestId,
          type: 'error',
          message: error instanceof Error ? error.message : '翻译失败。'
        })
      }
    } finally {
      if (timeout) clearTimeout(timeout)
      this.requests.delete(requestId)
    }
  }

  private isReady(
    provider: TranslationProviderConfig,
    credentials: Record<string, string>
  ): boolean {
    const options = provider.options
    switch (provider.kind) {
      case 'openai-compatible':
        return Boolean(options.baseUrl && options.model)
      case 'system':
        return isSystemTranslationAvailable()
      case 'youdao-web':
      case 'google-web':
      case 'bing-web':
        return true
      case 'volcano':
        return Boolean(credentials.accessKeyId && credentials.secretAccessKey)
      case 'baidu':
        return Boolean(options.appId && credentials.secretKey)
      case 'google':
      case 'microsoft':
      case 'deepl':
        return Boolean(credentials.apiKey)
    }
  }
}

function validateProvider(value: TranslationSaveProviderRequest): void {
  if (!value || typeof value !== 'object' || typeof value.id !== 'string') {
    throw new Error('翻译服务设置无效。')
  }
  if (!/^[a-zA-Z0-9-]{1,100}$/.test(value.id)) throw new Error('翻译服务 ID 无效。')
  if (!Object.hasOwn(adapters, value.kind)) throw new Error('不支持的翻译服务。')
  if (value.id === SYSTEM_TRANSLATION_PROVIDER_ID && value.kind !== 'system') {
    throw new Error('翻译服务 ID 无效。')
  }
  if (value.kind === 'system' && value.id !== SYSTEM_TRANSLATION_PROVIDER_ID) {
    throw new Error('系统翻译不能重复添加。')
  }
  if (value.kind === 'system' && process.platform !== 'darwin') {
    throw new Error('系统翻译仅支持 macOS。')
  }
  if (typeof value.name !== 'string' || !value.name.trim()) {
    throw new Error('请填写服务名称。')
  }
  if (typeof value.enabled !== 'boolean' || !value.options || typeof value.options !== 'object') {
    throw new Error('翻译服务设置无效。')
  }
  if (value.kind === 'openai-compatible') {
    if (!value.options.model?.trim() || !value.options.baseUrl?.trim()) {
      throw new Error('请填写服务地址和模型。')
    }
    if (!normalizeAiBaseUrl(value.options.baseUrl))
      throw new Error('请填写有效的 HTTP 或 HTTPS 服务地址。')
    if (value.options.providerId && !isAiProviderId(value.options.providerId))
      throw new Error('服务商无效。')
    parseAiExtraParams(value.options.extraParams ?? '')
  }
  if (value.kind === 'microsoft' && value.options.endpoint) {
    const url = new URL(value.options.endpoint)
    if (url.protocol !== 'https:') throw new Error('Microsoft 服务地址必须使用 HTTPS。')
  }
  if (value.kind === 'deepl' && !['free', 'pro'].includes(value.options.plan)) {
    throw new Error('请选择 DeepL 套餐。')
  }
}

function normalizeOptions(
  kind: TranslationProviderConfig['kind'],
  value: Record<string, string>
): Record<string, string> {
  const allowed: Record<TranslationProviderConfig['kind'], string[]> = {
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
  const options: Record<string, string> = {}
  for (const [key, item] of Object.entries(value)) {
    if (allowed[kind].includes(key) && typeof item === 'string') {
      options[key] = item.trim()
    }
  }
  return options
}

function validateRequest(request: TranslationRequest): void {
  if (
    !request ||
    typeof request.providerId !== 'string' ||
    typeof request.text !== 'string' ||
    !request.text.trim() ||
    request.text.length > TRANSLATION_MAX_TEXT_LENGTH ||
    !TRANSLATION_LANGUAGES.includes(request.targetLanguage) ||
    (request.sourceLanguage !== 'auto' &&
      !TRANSLATION_LANGUAGES.includes(request.sourceLanguage)) ||
    request.sourceLanguage === request.targetLanguage
  ) {
    throw new Error('翻译文本或语言设置无效。')
  }
}
