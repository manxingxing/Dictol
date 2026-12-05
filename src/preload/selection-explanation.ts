import { contextBridge, ipcRenderer } from 'electron'
import { createTtsPlayback } from './tts'
import { getSelectionSurfaceChromeMaterial } from '../shared/window-chrome'

import type { SelectionExplanationPayload } from '../shared/selection-explanation'

export type { SelectionExplanationPayload } from '../shared/selection-explanation'

type Subscriber = (payload: SelectionExplanationPayload) => void

let latestPayload: SelectionExplanationPayload | undefined
const subscribers = new Set<Subscriber>()

ipcRenderer.on('selection-explanation:update', (_event, payload: SelectionExplanationPayload) => {
  latestPayload = payload
  subscribers.forEach((subscriber) => subscriber(payload))
})

contextBridge.exposeInMainWorld(
  'dictolSelectionExplanation',
  Object.freeze({
    tts: createTtsPlayback(),
    nativeRoundedWindow: process.platform === 'darwin',
    chromeMaterial: getSelectionSurfaceChromeMaterial(process.platform, process.getSystemVersion()),
    onUpdate: (callback: Subscriber): (() => void) => {
      subscribers.add(callback)
      if (latestPayload) callback(latestPayload)
      return () => subscribers.delete(callback)
    },
    loadingReady: (requestId: number): void =>
      ipcRenderer.send('selection-explanation:loading-ready', requestId),
    lookupWord: (word: string): void => ipcRenderer.send('selection-explanation:lookup-word', word),
    showAi: (): void => ipcRenderer.send('selection-explanation:show-ai'),
    showContextLookup: (requestId: number): Promise<void> =>
      ipcRenderer.invoke('selection-explanation:show-context-lookup', requestId),
    returnToDictionary: (requestId: number): Promise<void> =>
      ipcRenderer.invoke('selection-explanation:return-to-dictionary', requestId),
    selectDictionary: (dictionaryId: string): void =>
      ipcRenderer.send('selection-explanation:select-dictionary', dictionaryId),
    close: (): void => ipcRenderer.send('selection-explanation:close'),
    togglePin: (): void => ipcRenderer.send('selection-explanation:toggle-pin'),
    openInMain: (): void => ipcRenderer.send('selection-explanation:open-in-main'),
    saveAiExplanationAsNote: (commentRich: string): Promise<void> =>
      ipcRenderer.invoke('selection-explanation:save-ai-explanation', commentRich),
    saveOcrExplanationAsExcerpt: (requestId: number): Promise<void> =>
      ipcRenderer.invoke('selection-explanation:save-ocr-explanation', requestId),
    isStarred: (word: string): Promise<boolean> =>
      ipcRenderer.invoke('selection-explanation:is-starred', word),
    toggleStar: (word: string): Promise<void> =>
      ipcRenderer.invoke('selection-explanation:toggle-star', word)
  })
)
