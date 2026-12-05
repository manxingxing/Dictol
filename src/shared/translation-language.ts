import { eld } from 'eld/medium'
import type { TranslationLanguage } from './translation'

const MAX_SAMPLE_LENGTH = 1000
const HIGH_CONFIDENCE_MARGIN = 0.15
const PRIMARY_BOOST = 0.15
const SECONDARY_BOOST = 0.12
const ENGLISH_FALLBACK_BOOST = 0.08
const UNRELIABLE_PRIMARY_BOOST = 0.25
const UNRELIABLE_SECONDARY_BOOST = 0.2
const UNRELIABLE_ENGLISH_FALLBACK_BOOST = 0.15
const LATIN_TRANSLATION_LANGUAGES = new Set<TranslationLanguage>(['en', 'fr', 'de'])

const URL_OR_EMAIL_PATTERN = /\b(?:https?:\/\/\S+|www\.\S+|[\w.+-]+@[\w.-]+\.[a-z]{2,})\b/giu
const LETTER_PATTERN = /\p{L}/u
const KANA_PATTERN = /[\p{Script=Hiragana}\p{Script=Katakana}]/gu
const HANGUL_PATTERN = /\p{Script=Hangul}/gu
const HAN_PATTERN = /\p{Script=Han}/gu
const LATIN_WORD_PATTERN = /(?:\p{Script=Latin}\p{M}*)+/gu
const SINGLE_LATIN_WORD_PATTERN =
  /^[\s\p{P}]*(?:\p{Script=Latin}\p{M}*)+(?:[-'’](?:\p{Script=Latin}\p{M}*)+)*[\s\p{P}]*$/u

const latinWordDetector = eld.newInstance()
latinWordDetector.setLanguageSubset([...LATIN_TRANSLATION_LANGUAGES])

export function defaultSecondaryTargetLanguage(
  targetLanguage: TranslationLanguage
): TranslationLanguage {
  return targetLanguage === 'zh' ? 'en' : 'zh'
}

export function normalizeLanguageCode(code: string | null | undefined): string | null {
  if (!code) return null
  const normalized = code.trim().toLowerCase().split(/[-_]/)[0]
  return normalized || null
}

/**
 * Detect the source language as an ISO 639-1 code. Standalone Latin words use the app's Latin
 * translation languages. Other text uses ELD's full language set.
 */
export function detectLanguage(
  text: string,
  preferences: readonly TranslationLanguage[] = []
): string | null {
  const sample = text.trim().slice(0, MAX_SAMPLE_LENGTH)
  if (!sample) return null

  const cleaned = sample.replace(URL_OR_EMAIL_PATTERN, ' ').trim()
  if (!cleaned || !LETTER_PATTERN.test(cleaned)) return null

  const kanaCount = cleaned.match(KANA_PATTERN)?.length ?? 0
  const hangulCount = cleaned.match(HANGUL_PATTERN)?.length ?? 0
  const hanCount = cleaned.match(HAN_PATTERN)?.length ?? 0
  const cjkCount = kanaCount + hangulCount + hanCount
  const latinWords = cleaned.match(LATIN_WORD_PATTERN)?.length ?? 0

  if (cjkCount > 0 && cjkCount >= latinWords) {
    if (kanaCount > 0 && hangulCount === 0) return 'ja'
    if (hangulCount > 0 && kanaCount === 0) return 'ko'
    if (preferences.includes('ja') && !preferences.includes('zh')) return 'ja'
    return 'zh'
  }

  const isSingleLatinWord = SINGLE_LATIN_WORD_PATTERN.test(cleaned)
  const detector = isSingleLatinWord ? latinWordDetector : eld
  const result = detector.detect(cleaned)
  const entries = Object.entries(result.getScores())
    .map(([language, score]) => [normalizeLanguageCode(language) ?? language, score] as const)
    .sort((a, b) => b[1] - a[1])

  const top1 = entries[0]
  const top2 = entries[1]
  const margin = top1 ? top1[1] - (top2?.[1] ?? 0) : 0
  const detectedCode = normalizeLanguageCode(result.language)

  if (detectedCode && result.isReliable() && margin >= HIGH_CONFIDENCE_MARGIN) {
    return detectedCode
  }

  const preferredLatin = preferences.find((language) => LATIN_TRANSLATION_LANGUAGES.has(language))
  const scoreKeys = new Set(entries.map(([language]) => language))

  if (isSingleLatinWord && !result.isReliable()) {
    const hasPreferredLatinCandidate = Boolean(preferredLatin && scoreKeys.has(preferredLatin))
    const hasEnglishCandidate = scoreKeys.has('en')
    if (!hasPreferredLatinCandidate && !hasEnglishCandidate) {
      return preferredLatin ?? 'en'
    }
  }

  if (entries.length > 0) {
    const [primary, secondary] = preferences
    const reliable = result.isReliable()
    const primaryBoost = reliable ? PRIMARY_BOOST : UNRELIABLE_PRIMARY_BOOST
    const secondaryBoost = reliable ? SECONDARY_BOOST : UNRELIABLE_SECONDARY_BOOST
    const englishBoost = reliable ? ENGLISH_FALLBACK_BOOST : UNRELIABLE_ENGLISH_FALLBACK_BOOST
    let bestLanguage = entries[0][0]
    let bestScore = -Infinity
    for (const [language, rawScore] of entries) {
      let score = rawScore
      if (language === primary) score += primaryBoost
      else if (language === secondary) score += secondaryBoost
      else if (language === 'en') score += englishBoost
      if (score > bestScore) {
        bestScore = score
        bestLanguage = language
      }
    }
    return bestLanguage
  }

  if (latinWords > 0 && cjkCount === 0) {
    return preferredLatin ?? 'en'
  }

  return detectedCode
}

export function resolveTargetLanguage(
  text: string,
  targetLanguage: TranslationLanguage,
  secondaryTargetLanguage: TranslationLanguage
): TranslationLanguage {
  if (targetLanguage === secondaryTargetLanguage) return targetLanguage
  const detected = detectLanguage(text, [targetLanguage, secondaryTargetLanguage])
  return detected === targetLanguage ? secondaryTargetLanguage : targetLanguage
}
