import { app } from 'electron'
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { release } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { TranslationLanguage, TranslationRequest } from '../../shared/translation'
import { detectLanguage } from '../../shared/translation-language'

const LANGUAGE_PACK_RETRY_DELAYS_MS = [500, 1_000]

type SystemTranslationResult = {
  text?: string
  detectedSourceLanguage?: string
  error?: string
  errorCode?: 'language-pack-unavailable'
}

function helperPath(): string {
  const resources = app.isPackaged
    ? join(process.resourcesPath, 'app.asar.unpacked', 'resources')
    : join(app.getAppPath(), 'resources')
  return join(resources, 'system-translation', 'dictol-system-translation')
}

export function isSystemTranslationAvailable(): boolean {
  return (
    process.platform === 'darwin' &&
    Number.parseInt(release(), 10) >= 24 &&
    existsSync(helperPath())
  )
}

export async function translateWithSystem(
  request: TranslationRequest,
  signal: AbortSignal,
  languagePreferences: readonly TranslationLanguage[] = []
): Promise<{ text: string; detectedSourceLanguage?: string }> {
  if (!isSystemTranslationAvailable()) {
    throw new Error('系统翻译需要 macOS 15 或更高版本。')
  }

  const resolvedSource =
    request.sourceLanguage === 'auto'
      ? detectLanguage(request.text, languagePreferences)
      : request.sourceLanguage
  if (!resolvedSource) {
    throw new Error('无法识别源语言，请手动选择源语言。')
  }
  if (resolvedSource === request.targetLanguage) {
    throw new Error('源语言和目标语言相同，无需翻译。')
  }

  let result = await requestSystemTranslation(request, resolvedSource, signal)
  for (const delayMs of LANGUAGE_PACK_RETRY_DELAYS_MS) {
    if (result.errorCode !== 'language-pack-unavailable') break
    await delay(delayMs, undefined, { signal })
    result = await requestSystemTranslation(request, resolvedSource, signal)
  }

  if (result.error) throw new Error(result.error)
  if (!result.text?.trim()) throw new Error('系统翻译没有返回译文。')
  return {
    text: result.text,
    detectedSourceLanguage: result.detectedSourceLanguage ?? resolvedSource
  }
}

function requestSystemTranslation(
  request: TranslationRequest,
  resolvedSource: string,
  signal: AbortSignal
): Promise<SystemTranslationResult> {
  signal.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(helperPath(), [], { stdio: ['pipe', 'pipe', 'pipe'], signal })
    let output = ''
    let diagnostic = ''
    child.stdout.setEncoding('utf8')
    child.stderr.setEncoding('utf8')
    child.stdout.on('data', (chunk: string) => {
      output += chunk
    })
    child.stderr.on('data', (chunk: string) => {
      diagnostic += chunk
    })
    child.stdin.on('error', reject)
    child.on('error', reject)
    child.on('close', (code) => {
      try {
        signal.throwIfAborted()
        resolve(JSON.parse(output) as SystemTranslationResult)
      } catch (error) {
        reject(
          error instanceof SyntaxError
            ? new Error(`系统翻译进程异常退出（${code ?? '未知'}）：${diagnostic.slice(0, 300)}`)
            : error
        )
      }
    })
    child.stdin.end(
      JSON.stringify({
        text: request.text,
        sourceLanguage: resolvedSource,
        targetLanguage: request.targetLanguage
      })
    )
  })
}
