import { useEffect, useState } from 'react'
import { Download, Share, X } from 'lucide-react'

/**
 * Floating "Install app" prompt (PWA, 2026-11-29).
 *
 * Shows as soon as the browser says the app is installable
 * (`beforeinstallprompt`), on every page, for every visitor — EXCEPT:
 * - anyone who already installed it (standalone display mode, iOS
 *   `navigator.standalone`, or the `appinstalled` event), and
 * - anyone who dismissed it in the last 7 days.
 *
 * RACE (fixed 2026-11-29): Chrome fires beforeinstallprompt ONCE, and it
 * can fire BEFORE the app bundle loads — a returning visitor whose
 * service worker is already active gets the event during page load,
 * before React exists. index.html therefore carries a tiny inline
 * script (runs during HTML parsing) that stashes the event on
 * window.__deferredInstallPrompt (plus a 'magician-install-ready'
 * event); this component reads the stash on mount AND listens for
 * both the native and the custom event.
 *
 * On iOS Safari there is no install event, so an installed check + a
 * short "Share → Add to Home Screen" hint is shown instead. Dismissal
 * and install state live in localStorage only — no server call, and
 * the prompt never blocks the page (it is a small floating card).
 */
export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

declare global {
  interface Window {
    __deferredInstallPrompt?: BeforeInstallPromptEvent
    /** Live mirror of this card's visibility — NotificationPrompt reads
        it (and the event below) so the two popups never stack. */
    __magicianInstallPromptVisible?: boolean
  }
}

const INSTALLED_KEY = 'magician-clipper.installed'
const DISMISSED_KEY = 'magician-clipper.install-dismissed-at'
const DISMISS_COOLDOWN_MS = 7 * 24 * 60 * 60 * 1000

function isStandalone(): boolean {
  if (typeof window === 'undefined') return false
  if (window.matchMedia('(display-mode: standalone)').matches) return true
  if (window.matchMedia('(display-mode: fullscreen)').matches) return true
  // iOS Safari: installed web apps report navigator.standalone.
  return (window.navigator as Navigator & { standalone?: boolean }).standalone === true
}

function isIos(): boolean {
  if (typeof window === 'undefined') return false
  const ua = window.navigator.userAgent
  // iPhone / iPod by UA; iPadOS 13+ reports as Macintosh — catch it via touch.
  const iosDevice =
    /iphone|ipad|ipod/i.test(ua) || (/macintosh/i.test(ua) && window.navigator.maxTouchPoints > 1)
  // Android Chrome also contains "Safari" in its UA — exclude it; on Android
  // the beforeinstallprompt path handles the prompt. (Do NOT test for
  // 'onbeforeinstallprompt' here: it exists on window in desktop Chrome
  // too, so it would wrongly suppress the hint.)
  return iosDevice && !/android/i.test(ua)
}

function dismissedRecently(): boolean {
  try {
    const at = Number(window.localStorage.getItem(DISMISSED_KEY) || 0)
    return at > 0 && Date.now() - at < DISMISS_COOLDOWN_MS
  } catch {
    return false
  }
}

export function InstallPrompt() {
  const [deferred, setDeferred] = useState<BeforeInstallPromptEvent | null>(null)
  const [showIosHint, setShowIosHint] = useState(false)
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    // Already installed — never show, and remember it.
    if (isStandalone()) {
      try {
        window.localStorage.setItem(INSTALLED_KEY, '1')
      } catch {
        /* storage unavailable — standalone check alone is enough */
      }
      return
    }
    try {
      if (window.localStorage.getItem(INSTALLED_KEY) === '1') return
    } catch {
      /* ignore — fall through to the normal checks */
    }
    if (dismissedRecently()) return

    const onBeforeInstall = (event: Event) => {
      // Hold the native prompt so our floating card's Install button fires it.
      event.preventDefault()
      setDeferred(event as BeforeInstallPromptEvent)
      setVisible(true)
    }
    const onReady = () => {
      // main.tsx stashed an event that fired before this component mounted.
      const stashed = window.__deferredInstallPrompt
      if (stashed) {
        setDeferred(stashed)
        setVisible(true)
      }
    }
    const onInstalled = () => {
      try {
        window.localStorage.setItem(INSTALLED_KEY, '1')
      } catch {
        /* ignore */
      }
      setDeferred(null)
      setVisible(false)
    }
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('magician-install-ready', onReady)
    window.addEventListener('appinstalled', onInstalled)
    window.addEventListener('magician-installed', onInstalled)
    // The event may already have been stashed before this component mounted.
    onReady()
    // iOS has no install event — show the manual hint on open.
    if (isIos()) {
      setShowIosHint(true)
      setVisible(true)
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('magician-install-ready', onReady)
      window.removeEventListener('appinstalled', onInstalled)
      window.removeEventListener('magician-installed', onInstalled)
    }
  }, [])

  // Notification sequencing (2026-12-06): broadcast visibility so the
  // first-visit notification popup (NotificationPrompt) can wait its
  // turn — the user never sees both popups at once. The window flag
  // is the synchronous mirror for a listener that mounts later.
  useEffect(() => {
    window.__magicianInstallPromptVisible = visible
    window.dispatchEvent(
      new CustomEvent('magician-install-prompt', { detail: { visible } }),
    )
  }, [visible])

  const dismiss = () => {
    try {
      window.localStorage.setItem(DISMISSED_KEY, String(Date.now()))
    } catch {
      /* ignore */
    }
    setVisible(false)
  }

  const install = async () => {
    if (!deferred) {
      dismiss()
      return
    }
    try {
      await deferred.prompt()
      const choice = await deferred.userChoice
      if (choice.outcome === 'accepted') {
        try {
          window.localStorage.setItem(INSTALLED_KEY, '1')
        } catch {
          /* ignore */
        }
      } else {
        dismiss()
      }
    } catch {
      dismiss()
    } finally {
      setDeferred(null)
      setVisible(false)
    }
  }

  if (!visible) return null

  return (
    <div
      role="dialog"
      aria-label="Install Magician Clipper app"
      className="fixed bottom-4 left-1/2 z-50 w-[calc(100%-2rem)] max-w-sm -translate-x-1/2"
    >
      <div className="flex items-center gap-3 rounded-2xl border border-ink-border bg-ink-panel p-3 shadow-aurora backdrop-blur-xl">
        <img
          src="/icons/icon-192.png"
          alt="Magician Clipper"
          className="h-11 w-11 shrink-0 rounded-xl"
        />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-bold text-white">Install Magician Clipper</p>
          {showIosHint ? (
            <p className="text-xs text-[var(--color-text-muted)]">
              Share dabayein, phir “Add to Home Screen” — app phone pe install ho jayegi.
            </p>
          ) : (
            <p className="text-xs text-[var(--color-text-muted)]">
              App ki tarah chalaye — fast, aur home screen se ek tap pe khule.
            </p>
          )}
        </div>
        {showIosHint ? (
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-ink-border bg-ink-panel2 text-white">
            <Share className="h-4 w-4" />
          </span>
        ) : (
          <button
            type="button"
            onClick={install}
            className="btn-aurora flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white"
          >
            <Download className="h-4 w-4" />
            Install
          </button>
        )}
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss install prompt"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[var(--color-text-muted)] hover:bg-white/5 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
