import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './tokens.css'
import './App.css'
import App from './App.tsx'
import { rememberInviteFromLink } from './lib/api'

rememberInviteFromLink()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
