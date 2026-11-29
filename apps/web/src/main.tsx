import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import './index.css'

// PWA (2026-11-29): register the service worker in production only.
// Registration never breaks the app — any failure is swallowed, and
// the worker itself never caches API traffic (see public/sw.js).
// (The beforeinstallprompt listener lives in index.html as an inline
// script — it must run during HTML parsing, before this bundle loads.)
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

// PWA (2026-11-29): register the service worker in production only.
// Registration never breaks the app — any failure is swallowed, and
// the worker itself never caches API traffic (see public/sw.js).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined)
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
