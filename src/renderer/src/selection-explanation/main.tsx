import '@/assets/main.css'
import './selection-explanation.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'

import { SelectionExplanationApp } from './SelectionExplanationApp'

const queryClient = new QueryClient({
  defaultOptions: { mutations: { retry: false, gcTime: 0 } }
})

if (window.dictolSelectionExplanation.chromeMaterial) {
  document.documentElement.dataset.chromeMaterial = window.dictolSelectionExplanation.chromeMaterial
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <SelectionExplanationApp />
    </QueryClientProvider>
  </StrictMode>
)
