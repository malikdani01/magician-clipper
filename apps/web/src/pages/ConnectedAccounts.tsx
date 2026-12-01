/**
 * Batch 26 (2026-12-01): Connected Accounts — TikTok / Instagram
 * via OAuth.
 *
 * HONEST BY CONSTRUCTION: there are NO developer apps yet, so
 * until the user creates one and saves its Client ID + Client
 * Secret here, each platform card shows "Not configured" and the
 * Connect button refuses with the server's exact reason — never
 * a fake connected state. Credentials are never returned by the
 * API (the form shows only "saved"), and tokens never appear
 * anywhere on this page.
 *
 * What the user must do (shown on the page): create the app at
 * TikTok for Developers / Meta for Developers, allow-list the
 * redirect URI shown on the card, and wait for the app's
 * approval — TikTok's video.upload scope and Instagram's
 * content-publish scope both need review, which can take days
 * and can be rejected. Until then, Post now fails honestly with
 * app_not_configured.
 */

import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { Link2, Loader2, PlugZap, Unplug } from 'lucide-react'
import { PageHeader } from '../components/PageHeader'
import {
  disconnectAccount,
  getConnectUrl,
  listConnectedAccounts,
  saveAppSettings,
  type ConnectedPlatform,
  type PlatformConnection,
} from '../lib/accounts'

const CALLBACK_ERRORS: Record<string, string> = {
  not_configured: 'The developer app is not configured — save its Client ID + Client Secret first.',
  invalid_state: 'The connection attempt expired or was tampered with — try connecting again.',
  missing_code: 'The platform did not return an authorisation code — try connecting again.',
  token_exchange_failed: 'The platform refused the authorisation code — try connecting again.',
  profile_failed: 'The platform did not return the account profile — try connecting again.',
  unknown_platform: 'Unknown platform — try connecting again.',
}

const APP_HELP: Record<ConnectedPlatform, { where: string; scopes: string; note: string }> = {
  tiktok: {
    where: 'TikTok for Developers → create an app → add the Login Kit + Content Posting API products',
    scopes: 'user.info.basic, video.upload',
    note: 'TikTok reviews the video.upload scope — approval can take days and can be rejected. Until it is approved, connecting works but posting is refused by TikTok.',
  },
  instagram: {
    where: 'Meta for Developers → create an app → add the Instagram API with Instagram Login product',
    scopes: 'instagram_business_basic, instagram_business_content_publish',
    note: 'Posting needs a Business or Creator Instagram account linked to a Facebook Page — a personal account cannot post through the API.',
  },
}

function PlatformCard({
  platform,
  onChanged,
}: {
  platform: PlatformConnection
  onChanged: () => void
}) {
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [saving, setSaving] = useState(false)
  const [connecting, setConnecting] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [savedNote, setSavedNote] = useState<string | null>(null)

  const { account, app } = platform
  const help = APP_HELP[platform.platform]
  const status = !app.configured
    ? 'not-configured'
    : account == null
      ? 'not-connected'
      : account.status === 'connected'
        ? 'connected'
        : 'token-expired'

  const save = async () => {
    if (!clientId.trim() && !clientSecret.trim()) {
      setError('Paste the Client ID and Client Secret first (or Clear to remove the saved ones).')
      return
    }
    setSaving(true)
    setError(null)
    setSavedNote(null)
    const result = await saveAppSettings(platform.platform, {
      ...(clientId.trim() ? { client_id: clientId.trim() } : {}),
      ...(clientSecret.trim() ? { client_secret: clientSecret.trim() } : {}),
    })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setClientId('')
    setClientSecret('')
    setSavedNote('App credentials saved.')
    onChanged()
  }

  const clear = async () => {
    setSaving(true)
    setError(null)
    setSavedNote(null)
    const result = await saveAppSettings(platform.platform, { clear: true })
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setSavedNote('App credentials removed.')
    onChanged()
  }

  const connect = async () => {
    setConnecting(true)
    setError(null)
    const result = await getConnectUrl(platform.platform)
    if (!result.ok) {
      setConnecting(false)
      setError(result.error)
      return
    }
    window.location.href = result.redirect_url
  }

  const disconnect = async () => {
    setDisconnecting(true)
    setError(null)
    const result = await disconnectAccount(platform.platform)
    setDisconnecting(false)
    if (!result.ok) {
      setError(result.error ?? 'Could not disconnect.')
      return
    }
    onChanged()
  }

  return (
    <section className="rounded-2xl border border-ink-border bg-ink-panel p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-white">{platform.platform_label}</h2>
        {status === 'connected' ? (
          <span className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300">
            Connected{account?.account_handle ? ` as ${account.account_handle}` : ''}
          </span>
        ) : status === 'token-expired' ? (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
            Token expired — reconnect
          </span>
        ) : status === 'not-configured' ? (
          <span className="rounded-full border border-amber-500/40 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-300">
            Not configured
          </span>
        ) : (
          <span className="rounded-full border border-ink-border bg-ink-panel2 px-3 py-1 text-xs font-semibold text-[var(--color-text-muted)]">
            Not connected
          </span>
        )}
      </div>

      {account != null ? (
        <div className="mt-3 rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2 text-sm">
          <p className="text-white">
            {account.account_name ?? account.account_handle ?? 'Connected account'}
          </p>
          <p className="mt-0.5 text-xs text-[var(--color-text-muted)]">
            {account.account_handle ? `${account.account_handle} · ` : ''}
            Connected{' '}
            {account.connected_at
              ? new Date(account.connected_at).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                  year: 'numeric',
                })
              : 'recently'}
            {account.token_expires_at
              ? ` · token expires ${new Date(account.token_expires_at).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`
              : ''}
          </p>
          {account.last_error ? (
            <p className="mt-1 text-xs text-amber-300">{account.last_error}</p>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4">
        <h3 className="text-sm font-semibold text-white">Developer app</h3>
        <p className="mt-1 text-xs text-[var(--color-text-muted)]">
          {help.where}. Scopes requested: <span className="text-white">{help.scopes}</span>.{' '}
          {help.note}
        </p>
        <p className="mt-2 text-xs text-[var(--color-text-muted)]">
          Allow-list this redirect URI in the app:{' '}
          <code className="break-all rounded bg-ink-panel2 px-1.5 py-0.5 text-[11px] text-white">
            {app.redirect_uri}
          </code>
        </p>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
            Client ID {app.has_client_id ? <span className="text-emerald-300">· saved</span> : null}
            <input
              type="text"
              value={clientId}
              onChange={(e) => setClientId(e.target.value)}
              placeholder={app.has_client_id ? 'Saved — paste a new one to replace it' : 'Paste the app Client ID'}
              autoComplete="off"
              className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-[var(--color-text-muted)]">
            Client Secret {app.has_client_secret ? <span className="text-emerald-300">· saved</span> : null}
            <input
              type="password"
              value={clientSecret}
              onChange={(e) => setClientSecret(e.target.value)}
              placeholder={app.has_client_secret ? 'Saved — paste a new one to replace it' : 'Paste the app Client Secret'}
              autoComplete="off"
              className="rounded-xl border border-ink-border bg-ink-panel px-3 py-2 text-sm text-white"
            />
          </label>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void save()}
            disabled={saving}
            className="rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save app credentials'}
          </button>
          {(app.has_client_id || app.has_client_secret) && (
            <button
              type="button"
              onClick={() => void clear()}
              disabled={saving}
              className="text-sm text-[var(--color-text-muted)] underline disabled:opacity-50"
            >
              Remove saved credentials
            </button>
          )}
          {savedNote ? <span className="text-xs text-emerald-300">{savedNote}</span> : null}
        </div>
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-ink-border pt-4">
        {account == null ? (
          <button
            type="button"
            onClick={() => void connect()}
            disabled={connecting || !app.configured}
            className="inline-flex items-center gap-2 rounded-xl bg-fuchsia-600 px-4 py-2 text-sm font-semibold text-white hover:bg-fuchsia-500 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {connecting ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />}
            {connecting ? 'Opening…' : `Connect ${platform.platform_label}`}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void disconnect()}
            disabled={disconnecting}
            className="inline-flex items-center gap-2 rounded-xl border border-ink-border px-4 py-2 text-sm font-semibold text-white hover:bg-ink-panel2 disabled:opacity-50"
          >
            <Unplug className="h-4 w-4" />
            {disconnecting ? 'Disconnecting…' : 'Disconnect'}
          </button>
        )}
        {!app.configured ? (
          <p className="text-xs text-amber-300">
            Connect is off until the developer app is saved above — the button stays disabled rather than
            pretending to connect.
          </p>
        ) : null}
        {status === 'token-expired' ? (
          <p className="text-xs text-amber-300">
            The saved token was rejected — connect again to get a fresh one.
          </p>
        ) : null}
      </div>

      {error ? <p className="mt-3 text-sm text-red-400">{error}</p> : null}
    </section>
  )
}

export function ConnectedAccountsPage() {
  const [params] = useSearchParams()
  const [platforms, setPlatforms] = useState<PlatformConnection[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setPlatforms(await listConnectedAccounts())
    } catch {
      setError('Could not load connected accounts.')
    }
    setLoading(false)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const connectedParam = params.get('connected')
  const errorParam = params.get('error')

  return (
    <div>
      <PageHeader
        title="Connected Accounts"
        subtitle="Connect your TikTok and Instagram accounts to post clips from here. Nothing is connected until you connect it."
      />
      <p className="mt-3 flex items-start gap-2 rounded-xl border border-ink-border bg-ink-panel px-4 py-3 text-sm text-[var(--color-text-muted)]">
        <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-brand-light" />
        <span>
          Posting needs your own developer app on each platform — TikTok and Instagram only let approved
          apps post. Save the app&apos;s Client ID + Client Secret below, connect your account, and Post
          now on the schedule page will use it. Until then, everything here tells you exactly what is
          missing instead of pretending to work.
        </span>
      </p>

      {connectedParam ? (
        <p className="mt-3 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-300">
          {connectedParam === 'tiktok' ? 'TikTok' : 'Instagram'} connected.
        </p>
      ) : null}
      {errorParam ? (
        <p className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-300">
          {CALLBACK_ERRORS[errorParam] ?? 'The connection did not complete — try again.'}
        </p>
      ) : null}

      {loading ? (
        <p className="mt-4 text-sm text-[var(--color-text-muted)]">Loading…</p>
      ) : error ? (
        <p className="mt-4 text-sm text-red-400">{error}</p>
      ) : platforms.length === 0 ? (
        <p className="mt-4 text-sm text-[var(--color-text-muted)]">
          Could not load the accounts — try reloading the page.
        </p>
      ) : (
        <div className="mt-4 space-y-4">
          {platforms.map((p) => (
            <PlatformCard key={p.platform} platform={p} onChanged={() => void load()} />
          ))}
        </div>
      )}
    </div>
  )
}
