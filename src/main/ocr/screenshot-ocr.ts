import {
  selectMacScreenshotRegion,
  selectWindowsScreenshotRegion,
  type CaptureBounds
} from '@dictol/ocr-native'
import { windowsOcrLanguage, type OcrConfig } from '../../shared/ocr-settings'
import { macOcrLanguages } from './mac-ocr-languages'
import { screenshotTranslationText } from './ocr-translation'

export { cancelScreenshotRegion } from '@dictol/ocr-native'

interface ScreenshotSelection {
  bounds: CaptureBounds
  recognize: () => Promise<string>
  dispose: () => void
}

/** Keep the cropped image native and use the settings from the start of the selection. */
export async function selectScreenshotRegion(
  config: OcrConfig
): Promise<ScreenshotSelection | null> {
  if ('recognitionMode' in config) {
    const mode = config.recognitionMode
    const selected = await selectMacScreenshotRegion()
    if (!selected) return null
    return {
      bounds: selected.bounds,
      recognize: async () => {
        const result = await selected.image.recognize(null, macOcrLanguages(mode), mode)
        return screenshotTranslationText(result.observations)
      },
      dispose: () => selected.image.dispose()
    }
  }
  const language = windowsOcrLanguage(config)
  const selected = await selectWindowsScreenshotRegion(config.captureEngine)
  if (!selected) return null
  return {
    bounds: selected.bounds,
    recognize: async () => {
      const result = await selected.image.recognize(null, language)
      return screenshotTranslationText(result.observations)
    },
    dispose: () => selected.image.dispose()
  }
}
