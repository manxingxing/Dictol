import { readAccessibleSelection } from '@dictol/accessibility-native'
import type { TextSelectionData } from 'selection-hook'
import { sentenceContextAt, type OcrSelection } from '../ocr/ocr-text'

const normalizeSelection = (text: string): string => text.replace(/\r\n?/g, '\n').trim()

export async function captureSelectionContext(
  selection: TextSelectionData
): Promise<OcrSelection | undefined> {
  const startedAt = performance.now()
  let failure: string | undefined = 'selection-unavailable'
  let timeout: ReturnType<typeof setTimeout> | undefined
  const rangePoint =
    selection.posLevel >= 3 && selection.startTop && selection.startBottom
      ? { x: selection.startTop.x, y: (selection.startTop.y + selection.startBottom.y) / 2 }
      : undefined
  const points = [selection.mousePosEnd, selection.mousePosStart, rangePoint].filter(
    (point) => point !== undefined
  )
  try {
    const lookup = await Promise.race([
      process.platform === 'darwin' && points.length
        ? readAccessibleSelection(points)
        : readAccessibleSelection(),
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), 1_200)
      })
    ])
    const result = lookup?.result
    if (!result) {
      failure = lookup ? (lookup.failure ?? 'selection-unavailable') : 'timeout'
      return undefined
    }
    const { text, start, end, programName } = result
    if (
      typeof text !== 'string' ||
      !Number.isSafeInteger(start) ||
      !Number.isSafeInteger(end) ||
      start < 0 ||
      end <= start ||
      end > text.length ||
      typeof programName !== 'string'
    ) {
      failure = 'invalid-selection-range'
      throw new Error('无效的无障碍选区范围。')
    }
    const selectedText = text.slice(start, end)
    if (
      !selection.programName ||
      programName.toLowerCase() !== selection.programName.toLowerCase()
    ) {
      failure = 'source-mismatch'
      return undefined
    }
    if (normalizeSelection(selectedText) !== normalizeSelection(selection.text)) {
      failure = 'selection-text-mismatch'
      return undefined
    }
    const context = sentenceContextAt(
      text.replaceAll('\uFFFC', ' '),
      start + selectedText.length - selectedText.trimStart().length,
      start + selectedText.trimEnd().length
    )
    if (!context) {
      failure = 'context-unavailable'
      return undefined
    }
    if (normalizeSelection(context.context) === normalizeSelection(selection.text)) {
      failure = 'selection-only'
      return undefined
    }
    failure = undefined
    return { word: selection.text.trim(), sentence: context.sentence, context: context.context }
  } finally {
    clearTimeout(timeout)
    console.info('[Accessibility] read Selection Context', {
      found: failure === undefined,
      failure: failure ?? null,
      elapsedMs: Math.round(performance.now() - startedAt)
    })
  }
}
