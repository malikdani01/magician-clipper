/**
 * First-visit notification popup — gating logic (2026-12-06).
 *
 * USER RULE (2026-12-06 ~12:22 PKT, clarified): the popup must NEVER
 * show on a plain website visit. It shows ONLY when the INSTALLED
 * app (Chrome three-dots → Install / Add to Home screen) is opened
 * for the first time. On the website the user enables notifications
 * manually from Settings → Notifications. Same rule in all three
 * apps (Radar, SMM Panel, Auto Clipper).
 *
 * This module is pure logic with no React import so it can be unit
 * tested with plain node (see scripts/test-notif-gate.mjs). The
 * component (components/NotificationPrompt.tsx) only wires these
 * helpers to the real browser + the existing push flow.
 */

export type NotifPromptFlag = 'allowed' | 'declined'

/** Single localStorage key. Values are only ever 'allowed' |
 * 'declined'. A website visit NEVER writes this key. */
export const NOTIF_PROMPT_FLAG_KEY = 'magician-clipper.notif-prompt'

/** Installed / standalone mode: PWA launched from the home screen
 * (Chrome/Android) or iOS "Add to Home Screen" (navigator.standalone).
 * A plain browser tab is never standalone. */
export function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false
  try {
    if (window.matchMedia('(display-mode: standalone)').matches) {
      return true
    }
  } catch {
    /* matchMedia unavailable — fall through to the iOS check */
  }
  return (
    (window.navigator as Navigator & { standalone?: boolean })
      .standalone === true
  )
}

export function readNotifPromptFlag(): NotifPromptFlag | null {
  try {
    const value = window.localStorage.getItem(NOTIF_PROMPT_FLAG_KEY)
    return value === 'allowed' || value === 'declined' ? value : null
  } catch {
    return null
  }
}

export function writeNotifPromptFlag(value: NotifPromptFlag): void {
  try {
    window.localStorage.setItem(NOTIF_PROMPT_FLAG_KEY, value)
  } catch {
    /* storage unavailable — the eligibility checks cover it */
  }
}

/** Called on the `appinstalled` event: a fresh install (or
 * reinstall) must get asked once on its first launch, so any
 * earlier answer is cleared. */
export function clearNotifPromptFlag(): void {
  try {
    window.localStorage.removeItem(NOTIF_PROMPT_FLAG_KEY)
  } catch {
    /* ignore */
  }
}

export interface NotifPromptGateInput {
  /** Installed-app launch — false on every plain website visit. */
  standalone: boolean
  /** A subscription is stored per user on the server, so the popup
   * can only work for a signed-in user. Signed-out visitors are
   * asked after they sign in, on the next navigation. */
  signedIn: boolean
  /** Web Push possible in this browser / context. */
  pushSupported: boolean
  /** Browser permission must still be undecided. */
  permission: NotificationPermission
  /** A previous answer ('allowed' | 'declined') — never ask again. */
  flag: NotifPromptFlag | null
  /** This browser already has a live push subscription. */
  hasSubscription: boolean
  /** The server has VAPID keys configured (else subscribing
   * cannot work at all). */
  vapidConfigured: boolean
}

/** Pure decision: every condition must hold, otherwise no popup. */
export function shouldShowNotifPrompt(
  input: NotifPromptGateInput,
): boolean {
  if (!input.standalone) return false
  if (!input.signedIn) return false
  if (!input.pushSupported) return false
  if (input.permission !== 'default') return false
  if (input.flag !== null) return false
  if (input.hasSubscription) return false
  if (!input.vapidConfigured) return false
  return true
}
