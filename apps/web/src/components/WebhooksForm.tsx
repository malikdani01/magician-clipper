/**
 * Batch 20 (2026-11-29): Webhooks settings form (Settings → Webhooks).
 *
 * The user registers a URL + the events they want (job.ready /
 * job.failed / clip.ready). The signing secret is shown EXACTLY
 * ONCE after creation — it signs every delivery (HMAC-SHA256,
 * X-Magician-Signature), so the page shows it in a highlighted box
 * with a Copy button and a clear warning. The delivery log under
 * each subscription is the honest record: one row per attempt,
 * real HTTP status or error, never a claimed success. A failed
 * delivery is retried once by the server.
 */
import { useEffect, useState } from 'react'
import { Check, Copy, Loader2, Webhook } from 'lucide-react'
import {
  WEBHOOK_EVENTS,
  WEBHOOK_EVENT_LABELS,
  createWebhook,
  deleteWebhook,
  listWebhookDeliveries,
  listWebhooks,
  updateWebhook,
  type WebhookDelivery,
  type WebhookEvent,
  type WebhookSubscription,
} from '../lib/webhooks'

const inputClass =
  'mt-2 w-full rounded-xl border border-ink-border bg-ink-panel2 px-3 py-2.5 text-sm text-white placeholder:text-[var(--color-text-muted)] focus:border-brand focus:outline-none disabled:cursor-not-allowed disabled:opacity-50'

function formatDate(value: string | null): string {
  if (!value) return '—'
  const d = new Date(value)
  return Number.isNaN(d.getTime()) ? value : d.toLocaleString()
}

export function WebhooksForm() {
  const [subs, setSubs] = useState<WebhookSubscription[]>([])
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [url, setUrl] = useState('')
  const [events, setEvents] = useState<WebhookEvent[]>(['job.ready'])
  const [creating, setCreating] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [newSecret, setNewSecret] = useState<{ url: string; secret: string } | null>(null)
  const [copied, setCopied] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<number | null>(null)
  const [openDeliveriesId, setOpenDeliveriesId] = useState<number | null>(null)
  const [deliveries, setDeliveries] = useState<WebhookDelivery[]>([])
  const [deliveriesError, setDeliveriesError] = useState<string | null>(null)
  const [loadingDeliveries, setLoadingDeliveries] = useState(false)

  async function refresh() {
    try {
      setSubs(await listWebhooks())
      setLoadError(null)
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Could not load webhooks.')
    } finally {
      setLoaded(true)
    }
  }

  useEffect(() => {
    void refresh()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toggleEvent(event: WebhookEvent) {
    setEvents((prev) =>
      prev.includes(event) ? prev.filter((e) => e !== event) : [...prev, event],
    )
  }

  async function create() {
    if (url.trim() === '' || events.length === 0) return
    setCreateError(null)
    setNewSecret(null)
    setCopied(false)
    setCreating(true)
    const result = await createWebhook(url.trim(), events)
    setCreating(false)
    if (!result.ok || !result.secret || !result.webhook) {
      setCreateError(result.error ?? 'Could not create the webhook.')
      return
    }
    setNewSecret({ url: result.webhook.url, secret: result.secret })
    setUrl('')
    void refresh()
  }

  async function toggleActive(sub: WebhookSubscription) {
    setActionError(null)
    setBusyId(sub.id)
    const result = await updateWebhook(sub.id, { active: !sub.active })
    setBusyId(null)
    if (!result.ok) {
      setActionError(result.error ?? 'Could not update the webhook.')
      return
    }
    void refresh()
  }

  async function remove(id: number) {
    setActionError(null)
    setBusyId(id)
    const result = await deleteWebhook(id)
    setBusyId(null)
    setConfirmDeleteId(null)
    if (!result.ok) {
      setActionError(result.error ?? 'Could not delete the webhook.')
      return
    }
    if (openDeliveriesId === id) setOpenDeliveriesId(null)
    void refresh()
  }

  async function toggleDeliveries(id: number) {
    if (openDeliveriesId === id) {
      setOpenDeliveriesId(null)
      return
    }
    setOpenDeliveriesId(id)
    setDeliveries([])
    setDeliveriesError(null)
    setLoadingDeliveries(true)
    try {
      setDeliveries(await listWebhookDeliveries(id))
    } catch (e) {
      setDeliveriesError(e instanceof Error ? e.message : 'Could not load deliveries.')
    } finally {
      setLoadingDeliveries(false)
    }
  }

  async function copySecret() {
    if (!newSecret) return
    try {
      await navigator.clipboard.writeText(newSecret.secret)
      setCopied(true)
    } catch {
      // Clipboard unavailable — the secret is still visible to copy by hand.
    }
  }

  if (!loaded) {
    return <p className="text-sm text-[var(--color-text-muted)]">Loading webhooks…</p>
  }

  return (
    <div className="max-w-2xl">
      <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
        <Webhook className="h-5 w-5" />
        Webhooks
      </h2>
      <p className="mt-1 text-sm text-[var(--color-text-muted)]">
        Get a signed JSON POST at your URL whenever a job finishes, fails, or a clip is ready —
        for Zapier, Make, n8n or your own server. Every delivery is signed with your secret
        (HMAC-SHA256, header <code className="rounded bg-ink-panel2 px-1 py-0.5 text-xs text-white">X-Magician-Signature</code>),
        retried once on failure, and recorded in the delivery log below.
      </p>
      {loadError ? (
        <p role="alert" className="mt-3 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200">
          {loadError}
        </p>
      ) : null}

      {newSecret ? (
        <div
          role="alert"
          className="mt-4 rounded-xl border border-amber-500/50 bg-amber-500/10 px-3 py-3"
        >
          <p className="text-sm font-semibold text-amber-200">
            Copy your signing secret now — it will not be shown again.
          </p>
          <div className="mt-2 flex items-center gap-2">
            <code className="min-w-0 flex-1 break-all rounded-lg bg-ink-panel2 px-3 py-2 text-xs text-white">
              {newSecret.secret}
            </code>
            <button
              type="button"
              onClick={() => void copySecret()}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel2"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? 'Copied' : 'Copy'}
            </button>
          </div>
          <p className="mt-2 text-xs text-[var(--color-text-muted)]">
            Webhook “{newSecret.url}” — verify each delivery by recomputing HMAC-SHA256 of the
            raw body with this secret and comparing it to the X-Magician-Signature header.
          </p>
          <button
            type="button"
            onClick={() => setNewSecret(null)}
            className="mt-2 text-xs font-semibold text-white underline"
          >
            I have saved it — hide the secret
          </button>
        </div>
      ) : null}

      <label className="mt-4 block text-sm font-medium text-white" htmlFor="webhook-url">
        Webhook URL (https)
        <input
          id="webhook-url"
          type="url"
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://example.com/magician-clipper-hook"
          className={inputClass}
        />
      </label>

      <fieldset className="mt-4">
        <legend className="text-sm font-medium text-white">Events — when to call this URL</legend>
        <div className="mt-2 space-y-2">
          {WEBHOOK_EVENTS.map((event) => (
            <label key={event} className="flex cursor-pointer items-center gap-3 text-sm text-white">
              <input
                type="checkbox"
                checked={events.includes(event)}
                onChange={() => toggleEvent(event)}
                className="h-4 w-4 accent-[var(--color-brand)]"
              />
              <span>
                <code className="rounded bg-ink-panel2 px-1.5 py-0.5 text-xs">{event}</code>{' '}
                <span className="text-[var(--color-text-muted)]">{WEBHOOK_EVENT_LABELS[event]}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      {createError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{createError}</p>
      ) : null}
      <div className="mt-4">
        <button
          type="button"
          onClick={() => void create()}
          disabled={creating || url.trim() === '' || events.length === 0}
          className="rounded-xl bg-brand px-4 py-2.5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          {creating ? 'Creating…' : 'Create webhook'}
        </button>
      </div>

      <h3 className="mt-8 text-sm font-semibold text-white">Your webhooks</h3>
      {subs.length === 0 ? (
        <p className="mt-2 text-sm text-[var(--color-text-muted)]">
          No webhooks yet — register a URL above to get notified when jobs finish.
        </p>
      ) : (
        <ul className="mt-3 space-y-2">
          {subs.map((sub) => (
            <li key={sub.id} className="rounded-xl bg-ink-panel2 p-3">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="break-all text-sm font-semibold text-white">{sub.url}</p>
                  <p className="mt-1 flex flex-wrap gap-1">
                    {sub.events.map((event) => (
                      <code key={event} className="rounded bg-ink-panel px-1.5 py-0.5 text-[11px] text-white">
                        {event}
                      </code>
                    ))}
                  </p>
                  <p className="mt-1 text-xs text-[var(--color-text-muted)]">
                    Last delivery: {formatDate(sub.last_delivery_at)} ·{' '}
                    {sub.active ? 'Active' : 'Paused'}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-2">
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-white">
                    <input
                      type="checkbox"
                      checked={sub.active}
                      disabled={busyId === sub.id}
                      onChange={() => void toggleActive(sub)}
                      className="h-4 w-4 accent-[var(--color-brand)]"
                    />
                    Active
                  </label>
                  {confirmDeleteId === sub.id ? (
                    <button
                      type="button"
                      onClick={() => void remove(sub.id)}
                      disabled={busyId === sub.id}
                      className="rounded-lg border border-red-500/60 bg-red-500/10 px-2.5 py-1.5 text-xs font-semibold text-red-200"
                    >
                      {busyId === sub.id ? 'Deleting…' : 'Confirm delete'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(sub.id)}
                      className="rounded-lg border border-ink-border px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-ink-panel"
                    >
                      Delete
                    </button>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => void toggleDeliveries(sub.id)}
                className="mt-2 text-xs font-semibold text-white underline"
              >
                {openDeliveriesId === sub.id ? 'Hide delivery log' : 'Show delivery log'}
              </button>
              {openDeliveriesId === sub.id ? (
                <div className="mt-2">
                  {loadingDeliveries ? (
                    <p className="flex items-center gap-2 text-xs text-[var(--color-text-muted)]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> Loading deliveries…
                    </p>
                  ) : deliveriesError ? (
                    <p role="alert" className="text-xs text-red-300">{deliveriesError}</p>
                  ) : deliveries.length === 0 ? (
                    <p className="text-xs text-[var(--color-text-muted)]">
                      No deliveries yet — nothing has fired for this webhook.
                    </p>
                  ) : (
                    <ul className="space-y-1.5">
                      {deliveries.map((d) => (
                        <li key={d.id} className="rounded-lg bg-ink-panel px-2.5 py-2 text-xs text-white">
                          <span className="font-semibold">{d.event}</span>{' '}
                          <span className="text-[var(--color-text-muted)]">
                            attempt {d.attempt} · {formatDate(d.delivered_at)} ·{' '}
                            {d.status_code !== null ? `HTTP ${d.status_code}` : 'no response'}
                          </span>
                          {d.error ? (
                            <span className="block break-words text-red-300">{d.error}</span>
                          ) : null}
                          {d.job_id !== null ? (
                            <span className="block text-[var(--color-text-muted)]">
                              Job #{d.job_id}
                              {d.clip_id !== null ? ` · Clip #${d.clip_id}` : ''}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {actionError ? (
        <p role="alert" className="mt-3 text-sm text-red-300">{actionError}</p>
      ) : null}
    </div>
  )
}
