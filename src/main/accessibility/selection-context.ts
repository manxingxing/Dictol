import { readAccessibleSelection } from '@dictol/accessibility-native'
import type { TextSelectionData } from 'selection-hook'
import { sentenceContextAt, type OcrSelection } from '../ocr/ocr-text'

const normalizeSelection = (text: string): string => text.replace(/\r\n?/g, '\n').trim()

export async function captureSelectionContext(
  selection: TextSelectionData
): Promise<OcrSelection | undefined> {
  let timeout: ReturnType<typeof setTimeout> | undefined
  try {
    const lookup = await Promise.race([
      readAccessibleSelection(),
      new Promise<undefined>((resolve) => {
        timeout = setTimeout(() => resolve(undefined), 1_200)
      })
    ])
    const result = lookup?.result
    if (!result) return undefined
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
      throw new Error('无效的无障碍选区范围。')
    }
    const selectedText = text.slice(start, end)
    if (
      !selection.programName ||
      programName.toLowerCase() !== selection.programName.toLowerCase() ||
      normalizeSelection(selectedText) !== normalizeSelection(selection.text)
    ) {
      return undefined
    }
    const context = sentenceContextAt(
      text.replaceAll('\uFFFC', ' '),
      start + selectedText.length - selectedText.trimStart().length,
      start + selectedText.trimEnd().length
    )
    if (!context || normalizeSelection(context.context) === normalizeSelection(selection.text)) {
      return undefined
    }
    return { word: selection.text.trim(), sentence: context.sentence, context: context.context }
  } finally {
    clearTimeout(timeout)
  }
}
