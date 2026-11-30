export type OcrAiExplanation = {
  phonetic: string
  sentenceMeaning: string
  wordMeaning: string
  usage: string
}

export type SilentOcrStatus = {
  shortcut: string
  registered: boolean
}

export type SilentOcrSettingResult = {
  ok: boolean
  status: SilentOcrStatus
  error?: string
}
