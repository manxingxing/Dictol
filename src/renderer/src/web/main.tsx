import './web.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { WebDictionaryApp } from './WebDictionaryApp'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <WebDictionaryApp />
  </StrictMode>
)
