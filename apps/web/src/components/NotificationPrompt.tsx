import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { BellRing, Loader2 } from 'lucide-react'
import { enablePush, getVapidPublicKey, pushSupport } from '../lib/push'
import {
  clearNotifPromptFlag,
  isStandaloneApp,
  readNotifPromptFlag,
  shouldShowNotifPrompt,
  writeNotifPromptFlag,
} from '../lib/notifPromptGate'
import { useAuth } from '../state/auth'
import { usePreferences } from '../state/preferences'

/**
 * First-visit notification permission popup (2026-12-06).
 *
 * USER RULE (2026-12-06 ~12:22 PKT, clarified): the popup shows
 * ONLY when the INSTALLED app is opened for the first time (Chrome
 * three-dots → Install / Add to Home screen, then open the app).
 * It NEVER shows on a plain website visit — on the website the
 * user enables notifications manually from Settings →
 * Notifications. Same rule in all three apps (Radar, SMM Panel,
 * Auto Clipper).
 *
 * The push system itself is complete (Settings → Notifications).
 * This popup asks ONCE, with a custom in-app card FIRST (never
 * the raw browser prompt out of nowhere): the "Allow" tap is a
 * real user gesture, so it can call the native permission prompt
 * and then run the EXISTING subscribe flow from lib/push.ts
 * (enablePush — the same function the Settings card uses; no
 * second subscription path, nothing faked).
 *
 * SHOW RULES (all must hold — see lib/notifPromptGate.ts):
 * - installed / standalone mode (never a browser tab);
 * - signed in (subscribing needs a user account — the server
 *   stores the subscription per user; signed-out visitors are
 *   asked after they sign in, on the next navigation);
 * - Web Push is supported in this browser;
 * - Notification.permission is still 'default' (never decided);
 * - this browser has no live push subscription yet;
 * - the server has VAPID keys configured (otherwise subscribing
 *   cannot work — the popup stays silent and the Settings card
 *   explains instead);
 * - no previous answer recorded in localStorage.
 *
 * NEVER SHOWS AGAIN AFTER either answer: "Allow" records
 * 'allowed', "Don't allow" / backdrop tap records 'declined' —
 * both permanent, no nagging, no re-ask after 7 days or ever.
 * The `appinstalled` event clears the flag, so a freshly
 * installed (or reinstalled) app is asked once on its first
 * launch. The choice can always be changed later in Settings →
 * Notifications (the popup says so).
 *
 * STYLE (user's reference, 2026-12-06): a bottom-sheet popup with
 * a bell icon — title "Allow Magician Clipper to send you
 * notifications?", a BLUE primary "Allow" button and a GREY
 * secondary "Don't allow" button, stacked full-width.
 *
 * SEQUENCING WITH THE PWA INSTALL CARD: the two popups never
 * stack. InstallPrompt broadcasts its visibility (window event
 * 'magician-install-prompt' + window.__magicianInstallPromptVisible
 * flag); this popup hides while the install card is up and appears
 * after it is dismissed or installed. Both can appear in the same
 * session — just never at the same time. The popup also waits
 * 1.5s after first paint / navigation so it never flashes over
 * the page load.
 */

const SHOW_DELAY_MS = 1500

declare global {
  interface Window {
    __magicianInstallPromptVisible?: boolean
  }
}

export function NotificationPrompt() {
  const { t } = usePreferences()
  const { token } = useAuth()
  const location = useLocation()
  const [eligible, setEligible] = useState(false)
  const [installVisible, setInstallVisible] = useState(
    () =>
      typeof window !== 'undefined' &&
      window.__magicianInstallPromptVisible === true,
  )
  const [busy, setBusy] = useState(false)
  // Bumped on `appinstalled` so eligibility is re-evaluated after a
  // (re)install clears the flag.
  const [installCount, setInstallCount] = useState(0)

  // Follow the install card's visibility so the two never stack.
  useEffect(() => {
    const onInstall = (event: Event) => {
      const detail = (event as CustomEvent<{ visible?: boolean }>).detail
      setInstallVisible(detail?.visible === true)
    }
    window.addEventListener('magician-install-prompt', onInstall)
    return () => window.removeEventListener('magician-install-prompt', onInstall)
  }, [])

  // A (re)install clears the previous answer so the freshly
  // installed app is asked once on its first launch.
  useEffect(() => {
    const onInstalled = () => {
      clearNotifPromptFlag()
      setInstallCount((n) => n + 1)
    }
    window.addEventListener('appinstalled', onInstalled)
    return () => window.removeEventListener('appinstalled', onInstalled)
  }, [])

  // Re-evaluate eligibility on first mount, on sign-in, on
  // navigation (a signed-out visitor lands on login first — the
  // popup's first real chance is the navigation after sign-in),
  // and after an install clears the flag.
  useEffect(() => {
    let cancelled = false
    const timer = window.setTimeout(() => {
      void (async () => {
        const flag = readNotifPromptFlag()
        const gate = shouldShowNotifPrompt({
          standalone: isStandaloneApp(),
          signedIn: Boolean(token),
          pushSupported: pushSupport().supported,
          permission:
            typeof Notification === 'undefined'
              ? 'denied'
              : Notification.permission,
          flag,
          // Async facts (subscription + VAPID) are checked below;
          // the gate is re-run with them before showing.
          hasSubscription: false,
          vapidConfigured: true,
        })
        if (!gate) return false
        try {
          const registration = await navigator.serviceWorker
            .getRegistration()
            .catch(() => undefined)
          const existing = await registration?.pushManager
            .getSubscription()
            .catch(() => null)
          if (existing) {
            // Already subscribed (e.g. from Settings) — never ask.
            writeNotifPromptFlag('allowed')
            return false
          }
        } catch {
          return false
        }
        // Server must have VAPID keys or subscribing cannot work.
        const publicKey = await getVapidPublicKey()
        if (publicKey === null) return false
        return true
      })().then((ok) => {
        if (!cancelled) setEligible(ok)
      })
    }, SHOW_DELAY_MS)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [token, location.pathname, installCount])

  // "Don't allow" / backdrop tap: permanent decline — never ask again.
  const dismiss = () => {
    writeNotifPromptFlag('declined')
    setEligible(false)
  }

  const onAllow = async () => {
    setBusy(true)
    try {
      // enablePush() is the Settings card's exact flow: native
      // permission prompt (a real user gesture — this tap), then
      // service-worker subscribe + server save.
      const state = await enablePush()
      if (state.status === 'denied') {
        // Native prompt denied — the browser blocks re-asking.
        writeNotifPromptFlag('declined')
      } else {
        // Subscribed ('on'), or the enable failed after the user
        // consented ('not-configured' / 'unsupported' / 'error'):
        // record the consent and never nag. The real retry path
        // stays in Settings → Notifications, which shows the
        // honest state.
        writeNotifPromptFlag('allowed')
      }
    } catch {
      // Server refused the subscription after consent — same rule:
      // no nagging; Settings shows the honest state and the retry.
      writeNotifPromptFlag('allowed')
    } finally {
      setBusy(false)
      setEligible(false)
    }
  }

  const visible = eligible && !installVisible
  if (!visible) return null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={t('notifPromptTitle')}
      className="fixed inset-0 z-[60] flex items-end justify-center"
    >
      <div
        className="absolute inset-0 bg-black/60"
        onClick={dismiss}
        aria-hidden="true"
      />
      {/* Bottom sheet (reference style): bell icon, blue Allow, grey
          Don't allow, stacked full-width. Max width keeps it a
          phone-sized sheet on desktop. */}
      <div className="relative w-full max-w-md rounded-t-3xl border-x border-t border-ink-border bg-ink-panel px-5 pb-6 pt-3 shadow-aurora">
        <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-white/15" aria-hidden="true" />
        <div className="flex items-start gap-3">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-blue-600/15 text-blue-400">
            <BellRing className="h-6 w-6" />
          </span>
          <div className="min-w-0 pt-0.5">
            <h2 className="text-base font-bold leading-snug text-white">
              {t('notifPromptTitle')}
            </h2>
            <p className="mt-1 text-sm leading-relaxed text-[var(--color-text-muted)]">
              {t('notifPromptBody')}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void onAllow()}
          disabled={busy}
          className="mt-4 flex w-full items-center justify-center gap-2 rounded-xl bg-blue-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-blue-700 disabled:opacity-60"
        >
          {busy ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <BellRing className="h-4 w-4" />
          )}
          {busy ? t('pushWorking') : t('notifPromptAllow')}
        </button>
        <button
          type="button"
          onClick={dismiss}
          disabled={busy}
          className="mt-2 w-full rounded-xl bg-white/10 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-white/15 disabled:opacity-60"
        >
          {t('notifPromptDeny')}
        </button>

        <p className="mt-3 text-center text-[11px] leading-relaxed text-[var(--color-text-muted)]">
          {t('notifPromptChangeLater')}
        </p>
      </div>
    </div>
  )
}
