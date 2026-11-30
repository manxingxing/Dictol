import { readAccessibleText } from '@dictol/accessibility-native'
import { screen } from 'electron'
import type { OcrLookupMode } from '../../app-runtime'
import type { AccessibleTextLookup } from '../types'

export async function readAccessibleTextAtCursor(
  mode: OcrLookupMode,
  includeContext = mode === 'ai'
): Promise<AccessibleTextLookup> {
  const pointer = screen.getCursorScreenPoint()
  const physical = screen.dipToScreenPoint(pointer)

  // const startedAt = performance.now()
  let timeout: ReturnType<typeof setTimeout> | undefined
  const lookup = await Promise.race([
    readAccessibleText(physical.x, physical.y, includeContext),
    new Promise<null>((resolve) => {
      timeout = setTimeout(() => resolve(null), 1_200)
    })
  ]).finally(() => clearTimeout(timeout))

  // console.info('[Accessibility] read Text Via Windows Accessibility API', lookup, {
  //   elapsedMs: Math.round(performance.now() - startedAt)
  // })

  if (!lookup) {
    return { failure: 'timeout' }
  }

  const result = lookup.result
  if (result && (result.word.includes('\uFFFC') || !/[\p{L}\p{N}]/u.test(result.word))) {
    return { failure: lookup.failure ?? 'object-placeholder' }
  }

  if (!result) return { failure: lookup.failure }

  const topLeft = screen.screenToDipPoint({ x: Math.floor(result.x), y: Math.floor(result.y) })
  const bottomRight = screen.screenToDipPoint({
    x: Math.ceil(result.x + result.width),
    y: Math.ceil(result.y + result.height)
  })

  return {
    result: {
      ...(result.text !== undefined && result.offset !== undefined
        ? { text: result.text.replaceAll('\uFFFC', ' '), offset: result.offset }
        : {}),
      word: result.word,
      bounds: {
        x: topLeft.x,
        y: topLeft.y,
        width: Math.max(1, bottomRight.x - topLeft.x),
        height: Math.max(1, bottomRight.y - topLeft.y)
      }
    },
    failure: lookup.failure
  }
}
