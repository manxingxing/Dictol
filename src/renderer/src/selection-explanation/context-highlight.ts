export type ContextTextSegment = {
  text: string
  highlighted: boolean
}

const SPACE_DELIMITED_WORD_CHAR = /[\p{L}\p{N}]/u
const NON_SPACED_SCRIPT_CHAR =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u

function isSpaceDelimitedWordChar(char: string | undefined): boolean {
  if (!char) return false
  return SPACE_DELIMITED_WORD_CHAR.test(char) && !NON_SPACED_SCRIPT_CHAR.test(char)
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function lastCodePointBefore(text: string, index: number): string | undefined {
  if (index <= 0) return undefined
  return Array.from(text.slice(0, index)).at(-1)
}

function firstCodePointAt(text: string, index: number): string | undefined {
  if (index >= text.length) return undefined
  const codePoint = text.codePointAt(index)
  return codePoint === undefined ? undefined : String.fromCodePoint(codePoint)
}

export function splitSentenceWithTargetWord(sentence: string, word: string): ContextTextSegment[] {
  if (!sentence) return []
  const target = word.trim()
  if (!target) return [{ text: sentence, highlighted: false }]

  const targetChars = Array.from(target)
  const checkStartBoundary = isSpaceDelimitedWordChar(targetChars[0])
  const checkEndBoundary = isSpaceDelimitedWordChar(targetChars.at(-1))

  const pattern = new RegExp(escapeRegExp(target), 'giu')
  const segments: ContextTextSegment[] = []
  let cursor = 0

  for (const match of sentence.matchAll(pattern)) {
    const start = match.index
    const matchedText = match[0]
    if (start === undefined || !matchedText) continue
    const end = start + matchedText.length

    if (checkStartBoundary && isSpaceDelimitedWordChar(lastCodePointBefore(sentence, start))) {
      continue
    }
    if (checkEndBoundary && isSpaceDelimitedWordChar(firstCodePointAt(sentence, end))) {
      continue
    }

    if (start > cursor) {
      segments.push({ text: sentence.slice(cursor, start), highlighted: false })
    }
    segments.push({ text: matchedText, highlighted: true })
    cursor = end
  }

  if (segments.length === 0) {
    return [{ text: sentence, highlighted: false }]
  }

  if (cursor < sentence.length) {
    segments.push({ text: sentence.slice(cursor), highlighted: false })
  }

  return segments
}
