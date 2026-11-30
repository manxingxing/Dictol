import { recognizeMacText, recognizeWindowsText } from '@dictol/ocr-native'
import { clipboard, screen, type ClipboardItem, type Point } from 'electron'
import sharp from 'sharp'
import { windowsOcrLanguage, type OcrConfig } from '../../shared/ocr-settings'
import { TRANSLATION_MAX_TEXT_LENGTH } from '../../shared/translation'
import type { AppRuntime } from '../app-runtime'
import { macOcrLanguages } from '../ocr/mac-ocr-languages'
import { OcrStatusWindow } from '../ocr/ocr-status-window'
import { screenshotTranslationText } from '../ocr/ocr-translation'

type ImageType = `image/${string}`
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const IMAGE_READ_ERROR = '无法读取剪贴板图片'
const CLIPBOARD_READ_ERROR = '无法读取剪贴板内容'

/** Translates the first clipboard image, or the first nonblank text when there is no image. */
export class ClipboardTranslationAction {
  private readonly status = new OcrStatusWindow()
  private requestId = 0

  constructor(private readonly runtime: AppRuntime) {}

  dispose(): void {
    this.requestId++
    this.status.close()
  }

  async translateFromClipboard(): Promise<void> {
    const requestId = ++this.requestId
    this.status.close()
    const anchor = screen.getCursorScreenPoint()
    let items: ClipboardItem[]
    try {
      items = await clipboard.read()
    } catch {
      this.showMessage(requestId, anchor, CLIPBOARD_READ_ERROR)
      return
    }
    if (requestId !== this.requestId) return

    for (const item of items) {
      const type = item.types.find((type): type is ImageType => type.startsWith('image/'))
      if (!type) continue
      await this.translateImage(item, type, requestId, anchor)
      return
    }

    for (const item of items) {
      if (!item.types.includes('text/plain')) continue
      let text: string
      try {
        const payload = await item.getType('text/plain')
        text = (await payload.text()).trim()
      } catch {
        this.showMessage(requestId, anchor, CLIPBOARD_READ_ERROR)
        return
      }
      if (requestId !== this.requestId) return
      if (text) {
        this.runtime.actions.translation.showSelection(text)
        return
      }
    }
  }

  private async translateImage(
    item: ClipboardItem,
    type: ImageType,
    requestId: number,
    anchor: Point
  ): Promise<void> {
    let png: Buffer
    try {
      png = await readPng(item, type)
    } catch {
      this.showMessage(requestId, anchor, IMAGE_READ_ERROR)
      return
    }
    if (requestId !== this.requestId) return

    let text: string
    try {
      text = await recognizeText(png, this.runtime.appConfig.load().ocr)
    } catch {
      if (requestId !== this.requestId) return
      let message = '剪贴板图片识别失败'
      if (type === 'image/png') {
        // Native OCR also rejects on decode errors. Only decode again on failure to distinguish them.
        try {
          await sharp(png).stats()
        } catch {
          message = IMAGE_READ_ERROR
        }
      }
      this.showMessage(requestId, anchor, message)
      return
    }
    if (requestId !== this.requestId) return
    if (!text) {
      this.status.showMessage(anchor, '没有识别到文字')
      return
    }
    this.runtime.actions.translation.showSelection(text)
  }

  private showMessage(requestId: number, anchor: Point, message: string): void {
    if (requestId === this.requestId) this.status.showMessage(anchor, message)
  }
}

async function readPng(item: ClipboardItem, type: ImageType): Promise<Buffer> {
  const payload = await item.getType(type)
  const bytes = Buffer.from(await payload.arrayBuffer())
  if (type !== 'image/png') return sharp(bytes).autoOrient().png().toBuffer()
  if (!bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE))
    throw new Error(IMAGE_READ_ERROR)
  return bytes
}

async function recognizeText(png: Buffer, config: OcrConfig): Promise<string> {
  const result =
    'recognitionMode' in config
      ? await recognizeMacText(png, macOcrLanguages(config.recognitionMode), config.recognitionMode)
      : await recognizeWindowsText(png, windowsOcrLanguage(config))
  return screenshotTranslationText(result.observations).slice(0, TRANSLATION_MAX_TEXT_LENGTH)
}
