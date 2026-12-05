import '@/assets/main.css'
import './selection-translation.css'
import { createRoot } from 'react-dom/client'
import { useEffect, useState } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { SelectionTranslationWorkbench } from './SelectionTranslationWorkbench'
import type { TtsPlayback } from '../../../shared/tts'
import type {
  SelectionTranslationPayload,
  TranslationEvent,
  TranslationLanguage,
  TranslationPublicConfig,
  TranslationRequest
} from '../../../shared/translation'

declare global {
  interface Window {
    dictolSelectionTranslation: {
      tts: TtsPlayback
      chromeMaterial: 'glass' | 'vibrancy' | 'mica' | null
      onUpdate: (callback: (payload: SelectionTranslationPayload) => void) => () => void
      getConfig: () => Promise<TranslationPublicConfig | null>
      resolveTargetLanguage: (text: string) => Promise<TranslationLanguage | null>
      start: (request: TranslationRequest) => Promise<string | null>
      cancel: (requestId: string) => void
      onEvent: (callback: (event: TranslationEvent) => void) => () => void
      togglePin: () => Promise<boolean>
      close: () => void
      setDesiredHeight: (version: number, height: number) => void
    }
  }
}

const queryClient = new QueryClient({
  defaultOptions: { mutations: { networkMode: 'always' } }
})

if (window.dictolSelectionTranslation.chromeMaterial) {
  document.documentElement.dataset.chromeMaterial = window.dictolSelectionTranslation.chromeMaterial
}

export function SelectionTranslationApp(): React.JSX.Element {
  const [selection, setSelection] = useState<SelectionTranslationPayload>()
  useEffect(() => window.dictolSelectionTranslation.onUpdate(setSelection), [])
  return (
    <SelectionTranslationWorkbench
      api={window.dictolSelectionTranslation}
      key={selection?.version ?? 0}
      onClose={() => window.dictolSelectionTranslation.close()}
      onTogglePin={window.dictolSelectionTranslation.togglePin}
      selection={selection}
      setDesiredHeight={window.dictolSelectionTranslation.setDesiredHeight}
    />
  )
}

createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={queryClient}>
    <SelectionTranslationApp />
  </QueryClientProvider>
)
