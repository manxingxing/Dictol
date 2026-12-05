import { net } from 'electron'
import type { TranslationAdapter } from './providers'

const PAGE_URL = 'https://www.bing.com/translator?mkt=zh-CN'

const LANGUAGE_CODES = {
  zh: 'zh-Hans',
  en: 'en',
  ja: 'ja',
  ko: 'ko',
  fr: 'fr',
  de: 'de',
  auto: 'auto-detect'
} as const

const HEADERS = {
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_0) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36'
}

type BingSession = {
  origin: string
  ig: string
  iid: string
  key: string
  token: string
  expiresAt: number
}

type BingResult =
  | Array<{
      detectedLanguage?: { language?: string }
      translations?: Array<{ text?: string }>
    }>
  | { statusCode?: number }

let cachedSession: BingSession | undefined

class BingSessionRedirect extends Error {}

async function requestBing(
  url: URL,
  signal: AbortSignal,
  body?: URLSearchParams
): Promise<{ content: string; origin: string }> {
  signal.throwIfAborted()
  let origin = url.origin
  const request = net.request({
    url: url.href,
    method: body ? 'POST' : 'GET',
    credentials: 'omit',
    redirect: 'manual',
    headers: body
      ? { ...HEADERS, 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' }
      : HEADERS
  })
  const abort = (): void => request.abort()
  signal.addEventListener('abort', abort, { once: true })
  try {
    return await new Promise((resolve, reject) => {
      request.on('error', reject)
      request.once('abort', () => reject(signal.reason))
      request.on('redirect', (_status, _method, newUrl) => {
        const destination = new URL(newUrl)
        if (
          destination.protocol !== 'https:' ||
          destination.port ||
          !/(^|\.)bing\.com$/.test(destination.hostname)
        ) {
          reject(new Error('Bing 网页版跳转到了无效的服务地址。'))
          request.abort()
          return
        }
        if (body) {
          reject(new BingSessionRedirect('Bing 网页版翻译会话发生跳转，请重试。'))
          request.abort()
          return
        }
        origin = destination.origin
        request.followRedirect()
      })
      request.once('response', (response) => {
        response.once('error', reject)
        if (response.statusCode < 200 || response.statusCode >= 300) {
          const message = body ? 'Bing 翻译网页版请求失败' : 'Bing 网页版初始化失败'
          reject(new Error(`${message}（${response.statusCode}）。`))
          request.abort()
          return
        }
        const chunks: Buffer[] = []
        response.on('data', (chunk) => {
          chunks.push(chunk)
        })
        response.once('end', () =>
          resolve({ content: new TextDecoder().decode(Buffer.concat(chunks)), origin })
        )
      })
      request.end(body?.toString())
    })
  } finally {
    signal.removeEventListener('abort', abort)
  }
}

async function getSession(signal: AbortSignal): Promise<BingSession> {
  if (cachedSession && cachedSession.expiresAt > Date.now()) return cachedSession
  const { content: html, origin } = await requestBing(new URL(PAGE_URL), signal)
  const ig = html.match(/IG:\s*"([^"]+)"/)?.[1]
  const iid = html.match(/data-iid\s*=\s*"([^"]+)"/)?.[1]
  const raw = html.match(/params_AbusePreventionHelper\s*=\s*\[([^\]]+)\]/)?.[1]
  const [key, token, lifetime] =
    raw?.split(',').map((part) => part.trim().replace(/^"|"$/g, '')) ?? []
  if (!ig || !iid || !key || !token) throw new Error('Bing 网页版没有返回翻译会话参数。')
  const lifetimeMs = Number(lifetime)
  cachedSession = {
    origin,
    ig,
    iid,
    key,
    token,
    expiresAt: Date.now() + (Number.isFinite(lifetimeMs) ? lifetimeMs / 2 : 30 * 60_000)
  }
  return cachedSession
}

async function requestTranslation(
  session: BingSession,
  text: string,
  from: string,
  to: string,
  signal: AbortSignal
): Promise<BingResult> {
  const url = new URL('/ttranslatev3', session.origin)
  url.search = new URLSearchParams({ isVertical: '1', IG: session.ig, IID: session.iid }).toString()
  const body = new URLSearchParams({
    text,
    fromLang: from,
    to,
    token: session.token,
    key: session.key,
    tryFetchingGenderDebiasedTranslations: 'true'
  })
  const { content } = await requestBing(url, signal, body)
  return JSON.parse(content) as BingResult
}

export const translateWithBingWeb: TranslationAdapter = async ({ request, signal }) => {
  if (request.text.length > 1000) {
    throw new Error('Bing 翻译网页版最多支持 1000 个字符。')
  }
  const translate = (session: BingSession): Promise<BingResult> =>
    requestTranslation(
      session,
      request.text,
      LANGUAGE_CODES[request.sourceLanguage],
      LANGUAGE_CODES[request.targetLanguage],
      signal
    )
  const session = await getSession(signal)
  let result = await translate(session).catch((error: unknown) => {
    if (error instanceof BingSessionRedirect) return undefined
    throw error
  })
  if (result === undefined || (!Array.isArray(result) && result.statusCode === 205)) {
    if (cachedSession === session) cachedSession = undefined
    result = await translate(await getSession(signal))
  }
  if (!Array.isArray(result))
    throw new Error(`Bing 翻译网页版返回错误（${result.statusCode ?? '未知'}）。`)
  const first = result[0]
  const text = first?.translations?.[0]?.text
  if (!text?.trim()) throw new Error('Bing 翻译网页版没有返回译文。')
  return { text, detectedSourceLanguage: first.detectedLanguage?.language }
}
