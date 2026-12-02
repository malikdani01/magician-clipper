import { useEffect, useState } from 'react'
import { Bell, BellOff, BellRing, Loader2 } from 'lucide-react'
import {
  deletePushSubscription,
  disablePush,
  enablePush,
  getPushState,
  type PushState,
} from '../lib/push'
import { usePreferences } from '../state/preferences'

/**
 * Web Push notifications (2026-12-02): the "Clip notifications"
 * toggle on Settings → Notifications. Default OFF — the browser
 * permission can only be granted by the user, never auto-enabled.
 *
 * The card never shows a fake "ON": every state comes from a real
 * check (browser support, server VAPID configuration, browser
 * permission, live subscription). Unsupported / blocked /
 * not-configured states show the honest reason, and the help text
 * says plainly that the phone plays its own notification sound
 * (a website cannot set a custom sound) and that the banner /
 * lock-screen display follows the phone's own settings.
 */
export function PushSettingsCard({ signedIn }: { signedIn: boolean }) {
  const { t } = usePreferences()
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<number | null>(null)

  useEffect(() => {
    if (!signedIn) return
    let cancelled = false
    void getPushState().then((s) => {
      if (!cancelled) setState(s)
    })
    return () => {
      cancelled = true
    }
  }, [signedIn])

  const refresh = async () => {
    setState(await getPushState())
  }

  const onEnable = async () => {
    setBusy(true)
    setError(null)
    try {
      setState(await enablePush())
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not turn on notifications.')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const onDisable = async () => {
    setBusy(true)
    setError(null)
    try {
      setState(await disablePush())
    } catch {
      setError('Could not turn off notifications.')
      await refresh()
    } finally {
      setBusy(false)
    }
  }

  const onRemove = async (id: number) => {
    setRemovingId(id)
    await deletePushSubscription(id)
    setRemovingId(null)
    await refresh()
  }

  const isOn = state?.status === 'on'
  const blocked =
    !signedIn ||
    state?.status === 'unsupported' ||
    state?.status === 'denied' ||
    state?.status === 'not-configured'

  return (
    <div className="rounded-xl border border-ink-border bg-ink-panel2 px-4 py-3">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          {isOn ? (
            <BellRing className="mt-0.5 h-5 w-5 shrink-0 text-brand-light" />
          ) : (
            <Bell className="mt-0.5 h-5 w-5 shrink-0 text-[var(--color-text-muted)]" />
          )}
          <div>
            <h3 className="text-sm font-semibold text-white">{t('pushTitle')}</h3>
            <p className="mt-0.5 text-xs leading-relaxed text-[var(--color-text-muted)]">
              {t('pushDesc')}
            </p>
          </div>
        </div>
        <button
          type="button"
          disabled={busy || blocked || state === null}
          onClick={() => void (isOn ? onDisable() : onEnable())}
          aria-pressed={isOn}
          className="flex shrink-0 items-center gap-1.5 rounded-full bg-gradient-to-br from-[#d946ef] to-[#7c3aed] px-3 py-1.5 text-xs font-semibold text-white shadow-aurora transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
        >
          {busy ? (
            <>
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              {t('pushWorking')}
            </>
          ) : isOn ? (
            <>
              <BellOff className="h-3.5 w-3.5" />
              {t('pushDisable')}
            </>
          ) : (
            <>
              <BellRing className="h-3.5 w-3.5" />
              {t('pushEnable')}
            </>
          )}
        </button>
      </div>

      <p className="mt-3 text-xs font-medium text-white">
        {!signedIn
          ? 'Sign in to turn on phone notifications.'
          : state === null
            ? t('pushWorking')
            : isOn
              ? t('pushOn')
              : state.status === 'off'
                ? t('pushOff')
                : state.status === 'unsupported'
                  ? t('pushUnsupportedBrowser')
                  : state.status === 'denied'
                    ? t('pushBlocked')
                    : state.status === 'not-configured'
                      ? t('pushNotConfigured')
                      : state.message}
      </p>

      {error ? (
        <p className="mt-2 text-xs text-red-400" role="alert">
          {error}
        </p>
      ) : null}

      {isOn && state.others.length > 0 ? (
        <div className="mt-3 border-t border-ink-border pt-3">
          <p className="text-xs font-semibold text-white">{t('pushOtherBrowsers')}</p>
          <ul className="mt-2 space-y-2">
            {state.others.map((s) => (
              <li
                key={s.id}
                className="flex items-center justify-between gap-3 text-xs text-[var(--color-text-muted)]"
              >
                <span className="min-w-0 truncate">
                  {s.label ?? s.user_agent ?? 'Browser'}
                  {s.created_at ? ` · ${new Date(s.created_at).toLocaleDateString()}` : ''}
                </span>
                <button
                  type="button"
                  disabled={removingId === s.id}
                  onClick={() => void onRemove(s.id)}
                  className="shrink-0 rounded-full border border-ink-border px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-white/5 disabled:opacity-40"
                >
                  {t('pushRemove')}
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <p className="mt-3 text-[11px] leading-relaxed text-[var(--color-text-muted)]">
        {t('pushSoundNote')}
      </p>
    </div>
  )
}
